import { keccak256, toBytes } from "viem";
import { describe, expect, it } from "vitest";
import { ENVELOPE_SCHEMA_VERSION, computeEventId } from "@mainspring/shared";
import { agreementIdBytes, attestationEventId, buildAttestationTypedData, idBytes } from "./registry";

const AGREEMENT_ID = "0xea88e67cf3b25d1ba0e309f05521a2dd34631d2fd12b415e32ca1076c8944d49" as const;

describe("agreement ids", () => {
  it("leaves a bytes32 id exactly as the registry expects it", () => {
    expect(agreementIdBytes(AGREEMENT_ID)).toBe(AGREEMENT_ID);
  });

  it("hashes a free-form id instead of passing it through", () => {
    expect(agreementIdBytes("AGR-F515")).toBe(keccak256(toBytes("AGR-F515")));
  });

  it("keeps the double-hash trap visible", () => {
    // Hashing an already-bytes32 id is the bug this helper exists to prevent: reads then return nothing.
    expect(idBytes(AGREEMENT_ID)).not.toBe(AGREEMENT_ID);
  });
});

describe("attestation event id", () => {
  const POLICY = `0x${"b2".repeat(32)}` as const;
  const EVIDENCE = `0x${"c3".repeat(32)}` as const;
  const PREVIOUS = `0x${"d4".repeat(32)}` as const;

  // The id the recorder derives for MILESTONE_VERIFIED from the receipt log, spec v0.2 §5 rule 7.
  const canonical = computeEventId({
    schemaVersion: ENVELOPE_SCHEMA_VERSION,
    agreementId: AGREEMENT_ID,
    milestoneId: 0,
    eventType: "MILESTONE_VERIFIED",
    actionSequence: 2,
    evidenceCommitment: EVIDENCE,
    previousEventId: PREVIOUS,
    policyHash: POLICY,
    policyVersion: 1,
  });

  const eventId = attestationEventId({
    agreementId: AGREEMENT_ID,
    stageId: 0,
    action: 1,
    evidenceHash: EVIDENCE,
    policyHash: POLICY,
    policyVersion: 1,
    actionSequence: 2n,
    previousEventId: PREVIOUS,
  });

  it("derives the id the recorder will recompute from the same receipt log", () => {
    expect(eventId).toBe(canonical);
  });

  it("signs exactly the derived id, never a hash of the bare field list", () => {
    // The old console signed keccak("<agreement>-<stage>-<action>-<sequence>-<deadline>"):
    // a deterministic nonce, not a commitment over the envelope. It must not come back.
    const nonce = keccak256(toBytes(`${AGREEMENT_ID}-0-1-2-1796920260`));
    expect(eventId).not.toBe(nonce);

    const typed = buildAttestationTypedData({
      eventId,
      agreementId: AGREEMENT_ID,
      stageId: 0,
      action: 1,
      evidenceHash: EVIDENCE,
      policyHash: POLICY,
      policyVersion: 1,
      actionSequence: 2n,
      deadline: 1_796_920_260n,
    });
    expect(typed.message.eventId).toBe(eventId);
  });

  it("changes when the chain head changes, because the id commits to the history", () => {
    expect(
      attestationEventId({
        agreementId: AGREEMENT_ID,
        stageId: 0,
        action: 1,
        evidenceHash: EVIDENCE,
        policyHash: POLICY,
        policyVersion: 1,
        actionSequence: 2n,
        previousEventId: `0x${"e5".repeat(32)}`,
      }),
    ).not.toBe(eventId);
  });
});
