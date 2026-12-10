import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ENVELOPE_REASONS,
  type EventEnvelope,
  computeEventId,
  envelopeIdFields,
  verifyEnvelope,
} from "@mainspring/shared";
import { describe, expect, it } from "vitest";
import { type ChainLog, deriveAttestationEventId, deriveHistory, headOf } from "../src/events/envelope-history.js";
import { Store } from "../src/store/index.js";

const AGREEMENT = `0x${"a1".repeat(32)}` as const;
const PAYER = "0x00000000000000000000000000000000000000a1" as const;
const PAYEE = "0x00000000000000000000000000000000000000a2" as const;
const VERIFIER = "0x00000000000000000000000000000000000000a3" as const;
const POLICY = `0x${"b2".repeat(32)}` as const;
const EVIDENCE_1 = `0x${"c3".repeat(32)}` as const;
const EVIDENCE_2 = `0x${"c4".repeat(32)}` as const;
const EVIDENCE_3 = `0x${"c5".repeat(32)}` as const;
const TX = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as const;

const T0 = 1_796_895_653;

/**
 * The chain logs of one two-stage agreement — submitted, rejected, resubmitted and paid — laid out
 * the way the contract actually emits them: one transaction can carry several logs, and `attest`
 * writes `StageOpened`/`AgreementCompleted` before its `ExecutionReceipt`.
 */
function proofLogs(): ChainLog[] {
  const out: ChainLog[] = [];
  let block = 76_600_000;
  let tx = 0;
  let logIndex = 0;

  /** Open a new transaction in a new block. */
  const txStart = () => {
    block += 5;
    tx += 1;
    logIndex = 0;
  };
  /** Emit one log in the transaction currently open. */
  const emit = (eventName: string, args: Record<string, unknown>) => {
    out.push({
      eventName,
      args,
      blockNumber: block,
      logIndex: logIndex++,
      txHash: TX(tx),
      blockTimestamp: T0 + block - 76_600_000,
      chainId: 5042002,
    });
  };
  /** One transaction carrying a single log. */
  const single = (eventName: string, args: Record<string, unknown>) => {
    txStart();
    emit(eventName, args);
  };

  single("AgreementRegistered", {
    agreementId: AGREEMENT,
    payer: PAYER,
    payee: PAYEE,
    verifier: VERIFIER,
    policyHash: POLICY,
    policyVersion: 1,
    stageCount: 2,
    termEpochs: 53,
    agreementEnd: BigInt(T0 + 86_400),
    flags: 1,
    totalEscrow: 20_000n,
  });
  single("StageOpened", { agreementId: AGREEMENT, stageId: 0 });
  single("EvidenceSubmitted", {
    agreementId: AGREEMENT,
    stageId: 0,
    evidenceHash: EVIDENCE_1,
    evidenceExpiresAt: BigInt(T0 + 90 * 86_400),
    actionSequence: 1n,
  });

  // attest with REJECT: StageRejected, then the receipt for the same fact.
  txStart();
  emit("StageRejected", {
    agreementId: AGREEMENT,
    stageId: 0,
    eventId: TX(999),
    evidenceHash: EVIDENCE_1,
    evidenceExpiresAt: BigInt(T0 + 90 * 86_400),
    actionSequence: 2n,
    timestamp: BigInt(T0 + 100),
  });
  emit("ExecutionReceipt", {
    agreementId: AGREEMENT,
    stageId: 0,
    eventId: TX(999),
    action: 2,
    evidenceHash: EVIDENCE_1,
    actionSequence: 2n,
    timestamp: BigInt(T0 + 100),
  });

  single("EvidenceSubmitted", {
    agreementId: AGREEMENT,
    stageId: 0,
    evidenceHash: EVIDENCE_2,
    evidenceExpiresAt: BigInt(T0 + 90 * 86_400),
    actionSequence: 3n,
  });

  // attest with APPROVE: the contract opens the next stage first, then emits its receipt.
  txStart();
  emit("StageOpened", { agreementId: AGREEMENT, stageId: 1 });
  emit("ExecutionReceipt", {
    agreementId: AGREEMENT,
    stageId: 0,
    eventId: TX(1000),
    action: 1,
    evidenceHash: EVIDENCE_2,
    actionSequence: 4n,
    timestamp: BigInt(T0 + 200),
  });

  single("EvidenceSubmitted", {
    agreementId: AGREEMENT,
    stageId: 1,
    evidenceHash: EVIDENCE_3,
    evidenceExpiresAt: BigInt(T0 + 90 * 86_400),
    actionSequence: 5n,
  });

  // The final approval completes the agreement: completion is emitted before the receipt too.
  txStart();
  emit("AgreementCompleted", { agreementId: AGREEMENT, timestamp: BigInt(T0 + 300) });
  emit("ExecutionReceipt", {
    agreementId: AGREEMENT,
    stageId: 1,
    eventId: TX(1001),
    action: 1,
    evidenceHash: EVIDENCE_3,
    actionSequence: 6n,
    timestamp: BigInt(T0 + 300),
  });

  return out;
}

const OBSERVED = "2026-12-10T12:00:00.000Z";

describe("deriveHistory", () => {
  it("maps the chain to the nine-type vocabulary, one envelope per protocol fact", () => {
    const { envelopes } = deriveHistory(proofLogs(), { observedAt: OBSERVED });
    expect(envelopes.map((e) => e.eventType)).toEqual([
      "AGREEMENT_CREATED",
      "AGREEMENT_SIGNED",
      "AGREEMENT_FUNDED",
      "AGREEMENT_ADVANCED",
      "MILESTONE_SUBMITTED",
      "MILESTONE_REJECTED",
      "MILESTONE_SUBMITTED",
      "MILESTONE_VERIFIED",
      "PAYMENT_EXECUTED",
      "AGREEMENT_ADVANCED",
      "MILESTONE_SUBMITTED",
      "MILESTONE_VERIFIED",
      "PAYMENT_EXECUTED",
      "AGREEMENT_COMPLETED",
    ]);
    expect(envelopes).toHaveLength(14);
    // The refusal appears exactly once even though the transaction emits two logs.
    expect(envelopes.filter((e) => e.eventType === "MILESTONE_REJECTED")).toHaveLength(1);
  });

  it("numbers the sequence contiguously and chains previousEventId", () => {
    const { envelopes } = deriveHistory(proofLogs(), { observedAt: OBSERVED });
    envelopes.forEach((envelope, index) => {
      expect(envelope.eventSequence).toBe(index + 1);
      expect(envelope.previousEventId).toBe(index === 0 ? null : envelopes[index - 1]?.eventId);
    });
  });

  it("is order-insensitive: shuffled logs fold to the same history", () => {
    const logs = proofLogs();
    const shuffled = [...logs].reverse();
    const a = deriveHistory(logs, { observedAt: OBSERVED });
    const b = deriveHistory(shuffled, { observedAt: OBSERVED });
    expect(b.envelopes.map((e) => e.eventId)).toEqual(a.envelopes.map((e) => e.eventId));
  });

  it("produces ids that follow from each record's own fields", () => {
    const { envelopes } = deriveHistory(proofLogs(), { observedAt: OBSERVED });
    for (const envelope of envelopes) {
      expect(computeEventId(envelopeIdFields(envelope))).toBe(envelope.eventId);
      expect(verifyEnvelope(envelope, { previous: null, seen: [] }).reasons).not.toContain(ENVELOPE_REASONS.idMismatch);
    }
  });

  it("keeps each stage's receipts on that stage, not on stage 0", () => {
    // `ExecutionReceipt` names the stage `stageId`; reading the wrong key folds every receipt to stage 0.
    const { envelopes } = deriveHistory(proofLogs(), { observedAt: OBSERVED });
    const stageOne = envelopes.filter((e) => e.milestoneId === 1).map((e) => e.eventType);
    expect(stageOne).toEqual(["AGREEMENT_ADVANCED", "MILESTONE_SUBMITTED", "MILESTONE_VERIFIED", "PAYMENT_EXECUTED"]);
  });

  it("carries the refused evidence commitment, not the accepted one, on the rejection", () => {
    const { envelopes } = deriveHistory(proofLogs(), { observedAt: OBSERVED });
    const rejected = envelopes.find((e) => e.eventType === "MILESTONE_REJECTED");
    const resubmitted = envelopes.filter((e) => e.eventType === "MILESTONE_SUBMITTED")[1];
    expect(rejected?.evidenceCommitment).toBe(EVIDENCE_1);
    expect(resubmitted?.evidenceCommitment).toBe(EVIDENCE_2);
  });

  it("orders a transaction causally: the decision, then the advance it opened", () => {
    // The contract emits StageOpened and AgreementCompleted *before* ExecutionReceipt inside one
    // transaction. Folding raw log order would put the advance before the decision that caused it,
    // and an id derived before signing could never match. This pins the causal order.
    const tx = TX(4242);
    const at = (eventName: string, logIndex: number, args: Record<string, unknown>): ChainLog => ({
      eventName,
      args,
      blockNumber: 76_700_000,
      logIndex,
      txHash: tx,
      blockTimestamp: T0 + 500,
      chainId: 5042002,
    });
    const logs: ChainLog[] = [
      at("AgreementRegistered", 0, {
        agreementId: AGREEMENT,
        payer: PAYER,
        payee: PAYEE,
        verifier: VERIFIER,
        policyHash: POLICY,
        policyVersion: 1,
        stageCount: 1,
        termEpochs: 53,
        agreementEnd: BigInt(T0 + 86_400),
        flags: 1,
        totalEscrow: 10_000n,
      }),
      at("EvidenceSubmitted", 1, {
        agreementId: AGREEMENT,
        stageId: 0,
        evidenceHash: EVIDENCE_1,
        evidenceExpiresAt: BigInt(T0 + 90 * 86_400),
        actionSequence: 1n,
      }),
      // One attest transaction, in the order the contract emits it:
      at("StageOpened", 2, { agreementId: AGREEMENT, stageId: 1 }),
      at("AgreementCompleted", 3, { agreementId: AGREEMENT, timestamp: BigInt(T0 + 600) }),
      at("ExecutionReceipt", 4, {
        agreementId: AGREEMENT,
        stageId: 0,
        eventId: TX(77),
        action: 1,
        evidenceHash: EVIDENCE_1,
        actionSequence: 2n,
        timestamp: BigInt(T0 + 600),
      }),
    ];
    const { envelopes } = deriveHistory(logs, { observedAt: OBSERVED });
    const types = envelopes.map((e) => e.eventType);
    expect(types.indexOf("MILESTONE_VERIFIED")).toBeLessThan(types.indexOf("AGREEMENT_ADVANCED"));
    expect(types.indexOf("MILESTONE_VERIFIED")).toBeLessThan(types.indexOf("AGREEMENT_COMPLETED"));
    // And the id the verifier could have derived before signing is the one the fold produces.
    const submitted = envelopes.find((e) => e.eventType === "MILESTONE_SUBMITTED") as EventEnvelope;
    const derived = deriveAttestationEventId({
      agreementId: AGREEMENT,
      milestoneId: 0,
      eventType: "MILESTONE_VERIFIED",
      actionSequence: 2n,
      evidenceCommitment: EVIDENCE_1,
      previousEventId: submitted.eventId,
      policyHash: POLICY,
      policyVersion: 1,
    });
    expect(envelopes.find((e) => e.eventType === "MILESTONE_VERIFIED")?.eventId).toBe(derived);
  });

  it("refuses to fold a stream that starts mid-history", () => {
    const [, ...rest] = proofLogs();
    expect(() => deriveHistory(rest, { observedAt: OBSERVED })).toThrow(/before AgreementRegistered/);
  });

  it("reports an attested id that the chain named differently", () => {
    const { attestedIdMismatches } = deriveHistory(proofLogs(), { observedAt: OBSERVED, checkAttestedIds: true });
    // The fixture's chain ids are placeholders, so the check must flag all three attestations.
    expect(attestedIdMismatches.map((m) => m.eventType)).toEqual([
      "MILESTONE_REJECTED",
      "MILESTONE_VERIFIED",
      "MILESTONE_VERIFIED",
    ]);
  });
});

describe("deriveAttestationEventId", () => {
  it("matches the id the recorder will derive from the receipt log", () => {
    // Fold up to the submission, then derive the attestation id for the next fact.
    const logs = proofLogs().slice(0, 6); // through the resubmission
    const { envelopes } = deriveHistory(logs, { observedAt: OBSERVED });
    const head = headOf(envelopes) as EventEnvelope;
    const id = deriveAttestationEventId({
      agreementId: AGREEMENT,
      milestoneId: 0,
      eventType: "MILESTONE_VERIFIED",
      actionSequence: 4n,
      evidenceCommitment: EVIDENCE_2,
      previousEventId: head.eventId,
      policyHash: POLICY,
      policyVersion: 1,
    });
    const full = deriveHistory(proofLogs(), { observedAt: OBSERVED }).envelopes;
    expect(id).toBe(full.find((e) => e.eventType === "MILESTONE_VERIFIED")?.eventId);
  });

  it("derives the same id twice for the same logical event", () => {
    const args = {
      agreementId: AGREEMENT,
      milestoneId: 0,
      eventType: "MILESTONE_VERIFIED" as const,
      actionSequence: 4n,
      evidenceCommitment: EVIDENCE_2,
      previousEventId: null,
      policyHash: POLICY,
      policyVersion: 1,
    };
    expect(deriveAttestationEventId(args)).toBe(deriveAttestationEventId(args));
  });

  it("changes when the evidence commitment changes", () => {
    const base = {
      agreementId: AGREEMENT,
      milestoneId: 0,
      eventType: "MILESTONE_VERIFIED" as const,
      actionSequence: 4n,
      evidenceCommitment: EVIDENCE_2,
      previousEventId: null,
      policyHash: POLICY,
      policyVersion: 1,
    };
    expect(deriveAttestationEventId({ ...base, evidenceCommitment: EVIDENCE_1 })).not.toBe(
      deriveAttestationEventId(base),
    );
  });

  it("changes when the previous event id changes — the id commits to the history", () => {
    const base = {
      agreementId: AGREEMENT,
      milestoneId: 0,
      eventType: "MILESTONE_VERIFIED" as const,
      actionSequence: 4n,
      evidenceCommitment: EVIDENCE_2,
      previousEventId: null as `0x${string}` | null,
      policyHash: POLICY,
      policyVersion: 1,
    };
    expect(deriveAttestationEventId({ ...base, previousEventId: `0x${"12".repeat(32)}` })).not.toBe(
      deriveAttestationEventId(base),
    );
  });
});

describe("durable history", () => {
  it("survives a restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "envelopes-"));
    const { envelopes } = deriveHistory(proofLogs(), { observedAt: OBSERVED });
    const store = new Store(dir);
    expect(store.syncEnvelopes(envelopes).applied).toBe(envelopes.length);

    const reopened = new Store(dir);
    expect(reopened.envelopes(AGREEMENT).map((e) => e.eventId)).toEqual(envelopes.map((e) => e.eventId));
    expect(reopened.envelopeHead(AGREEMENT)?.eventId).toBe(envelopes.at(-1)?.eventId);
  });

  it("treats a replay as a no-op", () => {
    const dir = mkdtempSync(join(tmpdir(), "envelopes-"));
    const store = new Store(dir);
    const { envelopes } = deriveHistory(proofLogs(), { observedAt: OBSERVED });
    store.syncEnvelopes(envelopes);
    const again = store.syncEnvelopes(envelopes);
    expect(again.applied).toBe(0);
    expect(store.envelopes(AGREEMENT)).toHaveLength(envelopes.length);
  });

  it("refuses a record whose id does not follow from its fields", () => {
    const dir = mkdtempSync(join(tmpdir(), "envelopes-"));
    const store = new Store(dir);
    const { envelopes } = deriveHistory(proofLogs(), { observedAt: OBSERVED });
    const head = envelopes[0] as EventEnvelope;
    const tampered = { ...head, evidenceCommitment: `0x${"ee".repeat(32)}` as const };
    const result = store.appendEnvelope(tampered);
    expect(result.applied).toBe(false);
    expect(result.reason).toBe(ENVELOPE_REASONS.idMismatch);
  });

  it("refuses a broken link and an out-of-order sequence", () => {
    const dir = mkdtempSync(join(tmpdir(), "envelopes-"));
    const store = new Store(dir);
    const { envelopes } = deriveHistory(proofLogs(), { observedAt: OBSERVED });
    store.appendEnvelope(envelopes[0] as EventEnvelope);

    const third = envelopes[2] as EventEnvelope;
    expect(store.appendEnvelope(third).reason).toBe(ENVELOPE_REASONS.previousMismatch);
    expect(store.envelopes(AGREEMENT)).toHaveLength(1);
  });
});

describe("live history equals chain reconstruction", () => {
  it("derives the same ids whether written log by log or replayed in one fold", () => {
    const dir = mkdtempSync(join(tmpdir(), "envelopes-"));
    const store = new Store(dir);
    const logs = proofLogs();

    // Live path: the subscriber sees whole transactions arrive, one history sync per window. A
    // window always carries complete transactions, never half of one.
    const windows: ChainLog[][] = [];
    for (const log of logs) {
      const last = windows.at(-1);
      if (last && last[0]?.txHash === log.txHash && last[0]?.blockNumber === log.blockNumber) last.push(log);
      else windows.push([log]);
    }
    for (const window of windows) {
      const seen = logs.slice(0, logs.indexOf(window[0] as ChainLog) + window.length);
      store.syncEnvelopes(deriveHistory(seen, { observedAt: OBSERVED }).envelopes);
    }
    const live = store.envelopes(AGREEMENT);

    // Reconstruction path: one fold from the deployment block into a fresh store.
    const replayStore = new Store(mkdtempSync(join(tmpdir(), "envelopes-")));
    replayStore.syncEnvelopes(deriveHistory(logs, { observedAt: OBSERVED }).envelopes);
    const replayed = replayStore.envelopes(AGREEMENT);

    expect(live.map((e) => e.eventId)).toEqual(replayed.map((e) => e.eventId));
    expect(live.map((e) => e.eventSequence)).toEqual(replayed.map((e) => e.eventSequence));
  });
});
