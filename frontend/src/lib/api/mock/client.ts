import { keccak256, toBytes } from "viem";
import { APP, WALRUS } from "@/config";
import { sleep } from "@/lib/utils";
import type {
  Agreement,
  AgreementDetail,
  AgreementDraft,
  AgreementEvent,
  ApiClient,
  Attestation,
  AttestationInput,
  Evaluation,
  Evidence,
  EvidenceUploadInput,
  EvidenceUploadResult,
  Hex,
  Milestone,
  StreamStatus,
  WalrusClock,
} from "@/lib/api/types";
import { ApiError } from "@/lib/api/types";
import { AGREEMENTS, EVENTS, MILESTONES, MOCK_CURRENT_EPOCH } from "./data";

const clone = <T,>(value: T): T => structuredClone(value);
const now = () => new Date().toISOString();
const randomHex = (bytes: number): Hex => {
  const buf = crypto.getRandomValues(new Uint8Array(bytes));
  return `0x${Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("")}`;
};
const randomBlobId = () => {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const buf = crypto.getRandomValues(new Uint8Array(43));
  return Array.from(buf, (b) => alphabet[b % alphabet.length]).join("");
};

class MockApiClient implements ApiClient {
  readonly mode = "mock" as const;
  private agreements = clone(AGREEMENTS);
  private milestones = clone(MILESTONES);
  private events = clone(EVENTS);
  private listeners = new Set<(event: AgreementEvent) => void>();
  private streamStatus = new Set<(status: StreamStatus) => void>();
  private sequence = 100;

  private latency<T>(value: T, ms: number = APP.mockLatencyMs): Promise<T> {
    return sleep(ms + Math.random() * 120).then(() => value);
  }

  private summary(agreement: Agreement): Agreement {
    const milestones = this.milestones.filter((m) => m.agreementId === agreement.id);
    const paid = milestones.filter((m) => m.state === "PAID");
    return {
      ...agreement,
      milestoneCount: milestones.length,
      milestonesPaid: paid.length,
      paidUsdc: paid.reduce((sum, m) => sum + Number(m.amountUsdc), 0).toFixed(2),
      totalUsdc: milestones.reduce((sum, m) => sum + Number(m.amountUsdc), 0).toFixed(2),
    };
  }

  private detail(agreement: Agreement): AgreementDetail {
    return {
      agreement: this.summary(agreement),
      milestones: this.milestones
        .filter((m) => m.agreementId === agreement.id)
        .sort((a, b) => a.index - b.index),
      events: this.events
        .filter((e) => e.agreementId === agreement.id)
        .sort((a, b) => b.data.sequence - a.data.sequence),
    };
  }

  private emit(event: AgreementEvent) {
    this.events.push(event);
    for (const listener of this.listeners) listener(event);
  }

  private findMilestone(id: string): Milestone {
    const milestone = this.milestones.find((m) => m.id === id);
    if (!milestone) throw new ApiError(`Milestone ${id} not found`, "not_found", 404);
    return milestone;
  }

  private baseEvent(
    agreement: Agreement,
    type: AgreementEvent["type"],
    role: AgreementEvent["actorRole"],
    data: Partial<AgreementEvent["data"]> = {},
  ): AgreementEvent {
    const actor = { CLIENT: agreement.client, CONTRACTOR: agreement.contractor, VERIFIER: agreement.verifier }[
      role
    ].address;
    return {
      id: `evt_${agreement.id}_${this.sequence}`,
      agreementId: agreement.id,
      type,
      actor,
      actorRole: role,
      timestamp: now(),
      txHash: randomHex(32),
      blockNumber: 8_420_000 + Math.floor(Math.random() * 900),
      logIndex: Math.floor(Math.random() * 8),
      data: { sequence: this.sequence++, ...data },
    };
  }

  async listAgreements(): Promise<Agreement[]> {
    const list = this.agreements.map((a) => this.summary(a));
    return this.latency(list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
  }

  async getAgreement(id: string): Promise<AgreementDetail> {
    const agreement = this.agreements.find((a) => a.id === id);
    if (!agreement) throw new ApiError(`Agreement ${id} not found`, "not_found", 404);
    return this.latency(this.detail(agreement));
  }

  async createAgreement(draft: AgreementDraft): Promise<Agreement> {
    if (!draft.milestones.length) {
      throw new ApiError("An agreement needs at least one milestone", "validation_error", 422);
    }
    const total = draft.milestones.reduce((sum, m) => sum + Number(m.amountUsdc || 0), 0);
    const nextCode = 2404 + this.agreements.filter((a) => a.code.startsWith("AGR-24")).length;
    const id = `agr_${nextCode}`;
    const agreement: Agreement = {
      id,
      code: `AGR-${nextCode}`,
      title: draft.title,
      description: draft.description,
      state: "DRAFT",
      client: {
        role: "CLIENT",
        name: "Aurora Labs",
        address: "0x9F3c4B7d2A18eE6a05C9bB4c11D7Ae3F6c82B104",
        signedAt: now(),
      },
      contractor: { role: "CONTRACTOR", name: draft.contractor.name, address: draft.contractor.address },
      verifier: { role: "VERIFIER", name: draft.verifier.name, address: draft.verifier.address },
      totalUsdc: total.toFixed(2),
      fundedUsdc: "0.00",
      paidUsdc: "0.00",
      createdAt: now(),
      updatedAt: now(),
      milestoneCount: draft.milestones.length,
      milestonesPaid: 0,
      policy: {
        packageId: "0x7c1e4a9d2f6b8e05c3a7d1f4b9e2c6a8d0f3b5e7c9a1d4f6b8e2c0a5d7f9b13",
        registryObjectId: randomHex(32),
        version: "v2",
      },
    };
    this.agreements.unshift(agreement);
    draft.milestones.forEach((m, index) => {
      this.milestones.push({
        id: `${id.replace("agr_", "mil_")}_${index + 1}`,
        agreementId: id,
        index,
        title: m.title,
        description: m.description,
        amountUsdc: Number(m.amountUsdc || 0).toFixed(2),
        state: "LOCKED",
        dueAt: new Date(Date.now() + (index + 1) * 14 * 86_400_000).toISOString(),
        evidence: [],
      });
    });
    const event = this.baseEvent(agreement, "AGREEMENT_CREATED", "CLIENT");
    event.milestoneId = undefined;
    this.emit(event);
    return this.latency(agreement);
  }

  async fundAgreement(id: string, input: { txHash?: Hex }): Promise<Agreement> {
    const agreement = this.agreements.find((a) => a.id === id);
    if (!agreement) throw new ApiError(`Agreement ${id} not found`, "not_found", 404);
    if (agreement.state === "COMPLETED") {
      throw new ApiError("Completed agreements cannot be funded", "invalid_state", 409);
    }
    agreement.state = "ACTIVE";
    agreement.fundedUsdc = agreement.totalUsdc;
    agreement.fundingTxHash = input.txHash ?? randomHex(32);
    agreement.updatedAt = now();
    const first = this.milestones.find((m) => m.agreementId === id && m.index === 0);
    if (first && first.state === "LOCKED") first.state = "OPEN";
    this.emit(
      this.baseEvent(agreement, "AGREEMENT_FUNDED", "CLIENT", { amountUsdc: agreement.totalUsdc }),
    );
    return this.latency(agreement);
  }

  async uploadEvidence(milestoneId: string, input: EvidenceUploadInput): Promise<EvidenceUploadResult> {
    const milestone = this.findMilestone(milestoneId);
    if (milestone.state !== "OPEN") {
      throw new ApiError("Evidence can only be attached to an open milestone", "invalid_state", 409);
    }
    const limit = 25 * 1024 * 1024;
    if (input.file.size > limit) {
      throw new ApiError(
        "This file is over the 25 MB sealed envelope limit. Split the evidence or link a smaller bundle.",
        "payload_too_large",
        413,
      );
    }
    for (const step of [0.12, 0.34, 0.58, 0.81, 1]) {
      await sleep(280 + Math.random() * 320);
      input.onProgress?.(step);
    }
    const bytes = new Uint8Array(await input.file.arrayBuffer());
    const retentionExpiresAt = Math.floor(Date.now() / 1000) + input.epochs * WALRUS.epochSeconds;
    const evidence: Evidence = {
      blobId: randomBlobId(),
      expiryEpoch: MOCK_CURRENT_EPOCH + input.epochs,
      retentionExpiresAt,
      uploadedAt: now(),
      sizeBytes: input.file.size,
      contentType: input.file.type || "application/octet-stream",
      fileName: input.file.name,
      evidenceCommitment: keccak256(bytes),
      uploader: (milestone.evidence[0]?.uploader ?? "0x71aB5C93f0D2e7B84A6c1E9d3F508cA2b7D46e21") as Hex,
      policyId: "0x5e41c0d8b7a2e6f30971c4a8d2b6e0f37a91c5d4e8b2f6079a3c1d5e8f0b4a72",
      status: "AVAILABLE",
    };
    milestone.evidence.push(evidence);
    const agreement = this.agreements.find((a) => a.id === milestone.agreementId)!;
    agreement.updatedAt = now();
    const result: EvidenceUploadResult = {
      evidence,
      agreementId: agreement.id,
      milestoneId,
      evidenceHash: evidence.evidenceCommitment,
      evidenceExpiresAt: retentionExpiresAt,
      expectedSigner: agreement.contractor.address,
    };
    return this.latency(result);
  }

  async submitMilestone(milestoneId: string, input: { txHash?: Hex }): Promise<Milestone> {
    const milestone = this.findMilestone(milestoneId);
    if (milestone.state !== "OPEN") {
      throw new ApiError("Only an open milestone can be submitted", "invalid_state", 409);
    }
    if (!milestone.evidence.length) {
      throw new ApiError("Attach at least one sealed evidence file before submitting", "validation_error", 422);
    }
    milestone.state = "SUBMITTED";
    milestone.submittedAt = now();
    milestone.submitTxHash = input.txHash ?? randomHex(32);
    const agreement = this.agreements.find((a) => a.id === milestone.agreementId)!;
    agreement.updatedAt = now();
    this.emit(
      this.baseEvent(agreement, "MILESTONE_SUBMITTED", "CONTRACTOR", {
        milestoneTitle: milestone.title,
        amountUsdc: milestone.amountUsdc,
        blobIds: milestone.evidence.map((e) => e.blobId),
        evidenceCommitment: milestone.evidence[milestone.evidence.length - 1]?.evidenceCommitment,
      }),
    );
    return this.latency(milestone);
  }

  async evaluateMilestone(milestoneId: string): Promise<Evaluation> {
    const milestone = this.findMilestone(milestoneId);
    if (milestone.state !== "SUBMITTED") {
      throw new ApiError("This milestone is not awaiting a decision", "invalid_state", 409);
    }
    const evidence = milestone.evidence[milestone.evidence.length - 1];
    if (!evidence) throw new ApiError("No evidence commitment to attest", "validation_error", 422);
    const agreement = this.agreements.find((a) => a.id === milestone.agreementId)!;
    return this.latency({
      approved: true,
      action: 1,
      rule: { all: [{ field: "metrics.testsPassing", op: ">=", value: 10 }] },
      previousEventId: null,
      attestation: {
        eventId: randomHex(32),
        agreementId: keccak256(toBytes(milestone.agreementId)),
        milestoneId: milestone.index,
        action: 1,
        evidenceHash: evidence.evidenceCommitment,
        policyHash: `0x${"0".repeat(64)}`,
        policyVersion: Number(agreement.policy.version.replace(/\D/g, "")) || 1,
        actionSequence: BigInt(this.sequence),
        deadline: BigInt(Math.floor(Date.now() / 1000) + 3_600),
      },
      expectedSigner: agreement.verifier.address,
    });
  }

  async recordAttestation(milestoneId: string, input: AttestationInput): Promise<Milestone> {
    const milestone = this.findMilestone(milestoneId);
    if (milestone.state !== "SUBMITTED") {
      throw new ApiError("This milestone is not awaiting a decision", "invalid_state", 409);
    }
    const agreement = this.agreements.find((a) => a.id === milestone.agreementId)!;
    const approval = input.verdict === "APPROVE";
    const attestation: Attestation = {
      id: `att_${this.sequence + 1}`,
      eventId: `evt_${agreement.id}_${this.sequence}`,
      verdict: input.verdict,
      signer: agreement.verifier.address,
      signature: input.signature ?? randomHex(65),
      typedDataDigest: input.typedDataDigest ?? randomHex(32),
      signedAt: now(),
      reason: input.reason,
    };
    milestone.decidedAt = now();
    milestone.attestation = attestation;
    if (approval) {
      const verified = this.baseEvent(agreement, "MILESTONE_VERIFIED", "VERIFIER", {
        milestoneTitle: milestone.title,
        verdict: "APPROVE",
        evidenceCommitment: milestone.evidence[milestone.evidence.length - 1]?.evidenceCommitment,
      });
      verified.attestationId = attestation.id;
      this.emit(verified);
      milestone.state = "PAID";
      milestone.paymentTxHash = input.txHash ?? randomHex(32);
      this.emit(
        this.baseEvent(agreement, "PAYMENT_EXECUTED", "VERIFIER", {
          milestoneTitle: milestone.title,
          amountUsdc: milestone.amountUsdc,
        }),
      );
      const next = this.milestones
        .filter((m) => m.agreementId === agreement.id)
        .sort((a, b) => a.index - b.index)
        .find((m) => m.index === milestone.index + 1);
      if (next) {
        next.state = "OPEN";
        this.emit(
          this.baseEvent(agreement, "AGREEMENT_ADVANCED", "VERIFIER", { milestoneTitle: next.title }),
        );
      } else {
        agreement.state = "COMPLETED";
        this.emit(this.baseEvent(agreement, "AGREEMENT_COMPLETED", "VERIFIER", { amountUsdc: agreement.totalUsdc }));
      }
    } else {
      milestone.state = "OPEN";
      milestone.rejectionReason = input.reason;
      const rejected = this.baseEvent(agreement, "MILESTONE_REJECTED", "VERIFIER", {
        milestoneTitle: milestone.title,
        verdict: "REJECT",
        reason: input.reason,
      });
      rejected.attestationId = attestation.id;
      this.emit(rejected);
    }
    agreement.updatedAt = now();
    return this.latency(milestone);
  }

  async listEvents(agreementId?: string): Promise<AgreementEvent[]> {
    const list = this.events
      .filter((e) => !agreementId || e.agreementId === agreementId)
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    return this.latency(list);
  }

  streamEvents(onEvent: (event: AgreementEvent) => void, onStatus?: (status: StreamStatus) => void): () => void {
    this.listeners.add(onEvent);
    if (onStatus) {
      this.streamStatus.add(onStatus);
      onStatus("connecting");
      setTimeout(() => onStatus("open"), 420);
    }
    return () => {
      this.listeners.delete(onEvent);
      if (onStatus) this.streamStatus.delete(onStatus);
    };
  }

  async getAttestation(eventId: string): Promise<Attestation | null> {
    for (const milestone of this.milestones) {
      if (milestone.attestation?.eventId === eventId) return this.latency(milestone.attestation);
    }
    return this.latency(null);
  }

  async getWalrusClock(): Promise<WalrusClock> {
    return this.latency({ currentEpoch: MOCK_CURRENT_EPOCH, epochSeconds: WALRUS.epochSeconds }, 120);
  }
}

export const mockApi = new MockApiClient();
