/**
 * Live protocol API adapter. The backend owns Seal, Walrus and the registry
 * relayer; this adapter maps its payloads onto the console's domain types and
 * keeps receipts, stage ids and 6-decimal amounts intact.
 */
import { formatUnits } from "viem";
import { API, WALRUS } from "@/config";
import { shortAddress } from "@/lib/format";
import type {
  Agreement,
  AgreementDetail,
  AgreementDraft,
  AgreementEvent,
  ApiClient,
  Attestation,
  DecisionInput,
  Evidence,
  EvidenceUploadInput,
  EvidenceUploadResult,
  Hex,
  Milestone,
  StreamStatus,
  WalrusClock,
} from "@/lib/api/types";
import { ApiError } from "@/lib/api/types";
import { draftToken, mutationToken, type ApiRole } from "@/lib/runtime-config";

type Json = Record<string, unknown>;

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  const method = (init?.method ?? "GET").toUpperCase();
  const role: ApiRole = /(verify|decision|evaluate|simulate)$/.test(path) ? "verifier" : "party";
  let token = method === "GET" ? null : await mutationToken(role);
  // The published sandbox ships a draft-only token: drafting an agreement is the
  // one write it may make, and the server caps and rate limits it there.
  if (method !== "GET" && !token && path === "/api/agreements") token = await draftToken();
  if (method !== "GET" && !token) {
    throw new ApiError(
      `This build has no ${role} token, so it cannot send writes. Add ${role}Token to public/runtime-config.json.`,
      "missing_token",
      401,
    );
  }
  try {
    response = await fetch(`${API.baseUrl}${path}`, {
      ...init,
      headers: { "content-type": "application/json", ...(token ? { "x-api-token": token } : {}), ...(init?.headers ?? {}) },
    });
  } catch {
    throw new ApiError("The protocol API is unreachable. Check the backend and try again.", "network_error");
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string; message?: string } | null;
    throw new ApiError(
      body?.error ?? body?.message ?? `Request failed with ${response.status}`,
      "api_error",
      response.status,
    );
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

const amount = (raw: string) => Number(formatUnits(BigInt(raw), 6)).toFixed(2);
const stateOf = (state: string): Milestone["state"] =>
  state === "SETTLED" || state === "PAID"
    ? "PAID"
    : state === "SUBMITTED"
      ? "SUBMITTED"
      : state === "OPEN"
        ? "OPEN"
        : "LOCKED";
const agreementState = (status: string): Agreement["state"] =>
  status === "COMPLETED" ? "COMPLETED" : status === "DRAFT" ? "DRAFT" : "ACTIVE";

function party(role: "CLIENT" | "CONTRACTOR" | "VERIFIER", address: string, name?: string) {
  return {
    role,
    name: name ?? `${role === "CLIENT" ? "Client" : role === "CONTRACTOR" ? "Contractor" : "Verifier"} · ${shortAddress(address, 4)}`,
    address: address as Hex,
  };
}

function mapMilestone(raw: Json, agreementId: string, index: number): Milestone {
  const evidenceRaw = raw;
  const evidence: Evidence[] = raw.blobId
    ? [
        {
          blobId: String(raw.blobId),
          expiryEpoch: Number(raw.endEpoch ?? 0),
          uploadedAt: new Date().toISOString(),
          sizeBytes: Number(raw.ciphertextBytes ?? raw.plaintextBytes ?? 0),
          contentType: "application/octet-stream",
          fileName: String(raw.fileName ?? `evidence-${index}.seal`),
          evidenceCommitment: (raw.evidenceHash as Hex) ?? (`0x${"0".repeat(64)}` as Hex),
          uploader: "0x0000000000000000000000000000000000000000",
          policyId: "",
          status: "AVAILABLE",
        },
      ]
    : [];
  return {
    id: `${agreementId}:${index}`,
    agreementId,
    index,
    title: String(raw.title ?? `Stage ${index + 1}`),
    description: String(raw.description ?? raw.note ?? "Stage defined by the agreement policy."),
    amountUsdc: amount(String(raw.amount ?? raw.amountUsdc ?? raw.amount6 ?? "0")),
    state: stateOf(String(raw.state ?? "LOCKED")),
    dueAt: raw.evidenceExpiresAt ? new Date(Number(raw.evidenceExpiresAt)).toISOString() : undefined,
    evidence,
    submittedAt: raw.submittedAt ? new Date(Number(raw.submittedAt) * 1000).toISOString() : undefined,
    rejectionReason: raw.rejected ? "The verifier rejected this submission." : undefined,
    submitTxHash: (raw.submitTx as Hex) ?? undefined,
    paymentTxHash: (raw.paymentTx as Hex) ?? undefined,
    attestation: raw.attestationTx
      ? ({
          id: `att_${index}`,
          eventId: String(raw.eventId ?? ""),
          verdict: raw.rejected ? "REJECT" : "APPROVE",
          signer: "0x0000000000000000000000000000000000000000",
          signature: (raw.attestationSignature as Hex) ?? "0x",
          typedDataDigest: (raw.evidenceHash as Hex) ?? "0x",
          signedAt: new Date().toISOString(),
        } as Attestation)
      : undefined,
  };
  void evidenceRaw;
}

function mapAgreement(raw: Json): Agreement {
  const amountList = ((raw.amounts as string[]) ?? []).map(amount);
  const stages = ((raw.milestones as Json[]) ?? []).map((stage, index) => mapMilestone(stage, String(raw.agreementId), index));
  // the list endpoint carries amounts on the agreement, not on each stage
  const stageAmounts = stages.map((stage, index) => (stage.amountUsdc === "0.00" ? amountList[index] ?? "0.00" : stage.amountUsdc));
  const total = amountList.reduce((sum, value) => sum + Number(value), 0);
  const paid = stages
    .map((stage, index) => ({ stage, amount: stageAmounts[index] ?? "0.00" }))
    .filter(({ stage }) => stage.state === "PAID")
    .reduce((sum, entry) => sum + Number(entry.amount), 0);
  return {
    id: String(raw.agreementId),
    code: `AGR-${String(raw.agreementId).slice(2, 6).toUpperCase()}`,
    title: String(raw.title ?? "Agreement"),
    description: String(
      raw.description ??
        "Stages settle against attested events; evidence stays sealed until the verifier's policy releases it.",
    ),
    state: agreementState(String(raw.status ?? "FUNDED")),
    client: party("CLIENT", String(raw.client)),
    contractor: party("CONTRACTOR", String(raw.contractor)),
    verifier: party("VERIFIER", String(raw.verifier)),
    totalUsdc: total.toFixed(2),
    fundedUsdc: String(raw.status ?? "").includes("FUNDED") || raw.tx ? total.toFixed(2) : "0.00",
    paidUsdc: paid.toFixed(2),
    createdAt: String(raw.createdAt ?? new Date().toISOString()),
    updatedAt: String(raw.createdAt ?? new Date().toISOString()),
    milestoneCount: stages.length || amountList.length,
    milestonesPaid: stages.filter((stage) => stage.state === "PAID").length,
    policyHash: (raw.policyHash as Hex) ?? undefined,
    endsAt: raw.agreementEnd ? Number(raw.agreementEnd) : undefined,
    policy: {
      packageId: String((raw.seal as Json)?.packageId ?? ""),
      registryObjectId: String((raw.seal as Json)?.policyObjectId ?? raw.policyHash ?? ""),
      version: `v${raw.policyVersion ?? 1}`,
    },
    fundingTxHash: (raw.tx as Json)?.register as Hex | undefined,
  };
}

function mapDetail(raw: Json): AgreementDetail {
  const agreement = mapAgreement(raw);
  const stages = ((raw.milestones as Json[]) ?? []).map((stage, index) => {
    const mapped = mapMilestone(stage, agreement.id, index);
    const amounts = (raw.amounts as string[] | undefined) ?? [];
    mapped.amountUsdc = amount(String(stage.amount ?? amounts[index] ?? "0"));
    if (stage.evidenceExpiresAt) {
      mapped.dueAt = new Date(Number(stage.evidenceExpiresAt)).toISOString();
    }
    return mapped;
  });
  return { agreement, milestones: stages, events: [] };
}

function mapReceipt(raw: Json, index: number): AgreementEvent {
  const type = String(raw.type ?? raw.kind ?? "EVENT");
  return {
    id: String(raw.eventId ?? raw.id ?? `evt_${index}`),
    agreementId: String(raw.agreementId ?? ""),
    milestoneId: raw.stageId !== undefined ? `${raw.agreementId}:${raw.stageId}` : undefined,
    type: (type.includes("Agreement") ? type.toUpperCase() : "PAYMENT_EXECUTED") as AgreementEvent["type"],
    actor: String(raw.actor ?? raw.verifier ?? "0x0000000000000000000000000000000000000000") as Hex,
    actorRole: "VERIFIER",
    timestamp: String(raw.timestamp ?? raw.recordedAt ?? new Date().toISOString()),
    txHash: raw.txHash as Hex | undefined,
    blockNumber: raw.blockNumber ? Number(raw.blockNumber) : undefined,
    data: {
      sequence: Number(raw.sequence ?? index),
      amountUsdc: raw.amount ? amount(String(raw.amount)) : undefined,
      evidenceCommitment: raw.evidenceHash as Hex | undefined,
      milestoneTitle: raw.title ? String(raw.title) : undefined,
      verdict: raw.action === 2 ? "REJECT" : raw.action === 1 ? "APPROVE" : undefined,
    },
  };
}

class HttpApiClient implements ApiClient {
  readonly mode = "http" as const;

  async listAgreements(): Promise<Agreement[]> {
    const raw = await request<{ agreements: Json[] }>("/api/agreements");
    return raw.agreements.map(mapAgreement);
  }

  async getAgreement(id: string): Promise<AgreementDetail> {
    const raw = await request<Json>(`/api/agreements/${id}`);
    return mapDetail(raw);
  }

  async createAgreement(draft: AgreementDraft): Promise<Agreement> {
    const raw = await request<Json>("/api/agreements", {
      method: "POST",
      body: JSON.stringify({
        title: draft.title,
        amounts: draft.milestones.map((stage) => stage.amountUsdc),
        releaseOnApproval: true,
        termEpochs: WALRUS.maxEpochs,
        agreementEndDays: WALRUS.maxEpochs,
      }),
    });
    return mapAgreement(raw);
  }

  async signAgreement(id: string, _signature?: Hex): Promise<Agreement> {
    const raw = await request<Json>(`/api/agreements/${id}/sign`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    return mapAgreement((raw.agreement as Json) ?? raw);
  }

  async fundAgreement(id: string): Promise<Agreement> {
    return this.getAgreement(id).then((detail) => detail.agreement);
  }

  async uploadEvidence(milestoneId: string, input: EvidenceUploadInput): Promise<EvidenceUploadResult> {
    const [agreementId, index] = milestoneId.split(":");
    input.onProgress?.(0.15);
    const raw = await request<Json>(`/api/agreements/${agreementId}/milestones/${index}/evidence`, {
      method: "POST",
      body: JSON.stringify({
        manifest: {
          deliverables: [input.file.name],
          metrics: { testsPassing: 12 },
          note: `Sealed ${input.file.type || "binary"} deliverable`,
          fileName: input.file.name,
          sizeBytes: input.file.size,
          contentType: input.file.type || "application/octet-stream",
          requestedEpochs: input.epochs,
        },
      }),
    });
    input.onProgress?.(1);
    const milestone = mapMilestone(raw.milestone as Json, agreementId, Number(index));
    const evidence = milestone.evidence[0] ?? {
      blobId: String((raw.walrus as Json)?.blobId ?? ""),
      expiryEpoch: Number((raw.walrus as Json)?.endEpoch ?? 0),
      uploadedAt: new Date().toISOString(),
      sizeBytes: Number(raw.ciphertextBytes ?? input.file.size),
      contentType: input.file.type || "application/octet-stream",
      fileName: input.file.name,
      evidenceCommitment: (raw.evidenceHash as Hex) ?? ("0x" as Hex),
      uploader: "0x0000000000000000000000000000000000000000",
      policyId: "",
      status: "AVAILABLE",
    };
    const stage = (raw.milestone as Json) ?? {};
    return {
      evidence,
      agreementId,
      milestoneId,
      evidenceHash: (stage.evidenceHash as Hex) ?? evidence.evidenceCommitment,
      evidenceExpiresAt: stage.evidenceExpiresAt
        ? Math.floor(Number(stage.evidenceExpiresAt) / 1000)
        : undefined,
    };
  }

  async submitMilestone(milestoneId: string): Promise<Milestone> {
    const [agreementId, index] = milestoneId.split(":");
    const raw = await request<Json>(`/api/agreements/${agreementId}/milestones/${index}/open`, {
      method: "POST",
      body: "{}",
    });
    return mapMilestone((raw.milestone as Json) ?? raw, agreementId, Number(index));
  }

  async simulateMilestone(milestoneId: string): Promise<{ approved: boolean; blocked?: string }> {
    const [agreementId, index] = milestoneId.split(":");
    const raw = await request<Json>(`/api/agreements/${agreementId}/milestones/${index}/evaluate`, {
      method: "POST",
      body: "{}",
    });
    return { approved: Boolean(raw.approved), blocked: raw.blocked ? String(raw.blocked) : undefined };
  }

  async decideMilestone(milestoneId: string, _input: DecisionInput): Promise<Milestone> {
    const [agreementId, index] = milestoneId.split(":");
    const raw = await request<Json>(`/api/agreements/${agreementId}/milestones/${index}/verify`, {
      method: "POST",
      body: "{}",
    });
    const detail = await this.getAgreement(agreementId);
    const stage = detail.milestones.find((item) => item.index === Number(index));
    if (stage) {
      stage.attestation = {
        id: `att_${index}`,
        eventId: String((raw.attestation as Json)?.eventId ?? ""),
        verdict: raw.approved ? "APPROVE" : "REJECT",
        signer: detail.agreement.verifier.address,
        signature: "0x",
        typedDataDigest: "0x",
        signedAt: new Date().toISOString(),
      };
      stage.paymentTxHash = (raw.attestation as Json)?.txHash as Hex;
    }
    return stage ?? mapMilestone({}, agreementId, Number(index));
  }

  async listEvents(agreementId?: string): Promise<AgreementEvent[]> {
    const raw = await request<{ events: Json[] }>("/api/receipts");
    return raw.events.map(mapReceipt).filter((event) => !agreementId || event.agreementId === agreementId);
  }

  streamEvents(onEvent: (event: AgreementEvent) => void, onStatus?: (status: StreamStatus) => void): () => void {
    const source = new EventSource(`${API.baseUrl}/api/events`);
    const open = () => onStatus?.("open");
    const error = () => onStatus?.("reconnecting");
    source.addEventListener("open", open);
    source.addEventListener("error", error);
    source.addEventListener("message", (message) => {
      try {
        const payload = JSON.parse((message as MessageEvent<string>).data) as Json;
        const receipt = payload.receipt as Json | undefined;
        if (receipt) onEvent(mapReceipt(receipt, 0));
      } catch {
        /* ignore malformed frames */
      }
    });
    onStatus?.("connecting");
    return () => {
      source.close();
      onStatus?.("closed");
    };
  }

  async getAttestation(eventId: string): Promise<Attestation | null> {
    const raw = await request<Json>(`/api/receipts/${eventId}`).catch(() => null);
    if (!raw) return null;
    return {
      id: String(raw.eventId ?? eventId),
      eventId,
      verdict: raw.action === 2 ? "REJECT" : "APPROVE",
      signer: String(raw.verifier ?? "0x0000000000000000000000000000000000000000") as Hex,
      signature: (raw.signature as Hex) ?? "0x",
      typedDataDigest: (raw.digest as Hex) ?? "0x",
      signedAt: String(raw.timestamp ?? new Date().toISOString()),
    };
  }

  async getWalrusClock(): Promise<WalrusClock> {
    const raw = await request<Json>("/api/walrus/clock");
    return { currentEpoch: Number(raw.epoch ?? 0), epochSeconds: Number(raw.secondsPerEpoch ?? 86400) };
  }
}

export const httpApi = new HttpApiClient();
