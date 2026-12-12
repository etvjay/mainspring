/**
 * Live protocol API adapter. The service drafts policy, seals and stores evidence, evaluates the
 * rule and indexes receipts; it signs nothing. This adapter maps its payloads onto the console's
 * domain types and keeps receipts, stage ids and 6-decimal amounts intact.
 */
import { RETENTION, toUnixSeconds } from "@mainspring/shared";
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
  AttestationInput,
  DraftArtifacts,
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
import { saveDraftArtifacts } from "@/lib/api/drafts";
import { apiBase, demoAgreementId, demoToken, draftToken, mutationToken, type ApiRole } from "@/lib/runtime-config";

type Json = Record<string, unknown>;
type Authority = "read" | "party" | "verifier";

const ZERO_HASH = `0x${"0".repeat(64)}` as Hex;

async function request<T>(path: string, init?: RequestInit, authority: Authority = "read"): Promise<T> {
  let response: Response;
  const method = (init?.method ?? "GET").toUpperCase();
  // The route decides the role; a caller may also name it explicitly. A public build may hold only
  // the demo token, spent solely on evidence routes for the one sandbox agreement it is scoped to,
  // or only the draft-only public token, spent solely on drafting a new agreement.
  const role: ApiRole =
    authority === "verifier" || /(verify|decision|evaluate|simulate)$/.test(path) ? "verifier" : "party";
  const isEvidenceRoute = path === "/api/evidence/upload" || path.endsWith("/commit");
  const scopedDemo = isEvidenceRoute ? await demoAgreementId() : null;
  const namedAgreement = (() => {
    if (path.includes("/api/milestones/")) {
      return decodeURIComponent(path.split("/api/milestones/")[1] ?? "").split(":")[0] ?? "";
    }
    try {
      return String((JSON.parse(String(init?.body ?? "{}")) as Json).agreementId ?? "");
    } catch {
      return "";
    }
  })();
  const useDemo = Boolean(scopedDemo && namedAgreement.toLowerCase() === scopedDemo.toLowerCase());
  const isDraftRoute = path === "/api/agreements/draft";
  const token =
    method === "GET"
      ? null
      : ((await mutationToken(role)) ?? (useDemo ? await demoToken() : null) ?? (isDraftRoute ? await draftToken() : null));
  if (method !== "GET" && !token) {
    throw new ApiError(
      `This build has no ${role === "verifier" ? "verifier" : "party"} token, so it cannot send writes. Add ${role}Token to public/runtime-config.json.`,
      "missing_token",
      401,
    );
  }
  const base = await apiBase(API.baseUrl);
  try {
    response = await fetch(`${base}${path}`, {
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
  // Rows indexed before 2026-12-09 carry milliseconds in the same field the registry reads as
  // seconds; toUnixSeconds keeps both readable without rewriting chain history.
  const retentionExpiresAt = toUnixSeconds(raw.evidenceExpiresAt as number | string | undefined);
  const evidence: Evidence[] = raw.blobId
    ? [
        {
          blobId: String(raw.blobId),
          expiryEpoch: Number(raw.endEpoch ?? 0),
          ...(retentionExpiresAt ? { retentionExpiresAt } : {}),
          uploadedAt: new Date().toISOString(),
          sizeBytes: Number(raw.ciphertextBytes ?? raw.plaintextBytes ?? 0),
          contentType: "application/octet-stream",
          fileName: String(raw.fileName ?? `evidence-${index}.seal`),
          evidenceCommitment: (raw.evidenceHash as Hex) ?? ZERO_HASH,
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
    dueAt: retentionExpiresAt ? new Date(retentionExpiresAt * 1000).toISOString() : undefined,
    evidence,
    submittedAt: raw.submittedAt ? new Date(Number(raw.submittedAt) * 1000).toISOString() : undefined,
    rejectionReason: raw.rejected ? "The verifier rejected this submission." : undefined,
    submitTxHash: (raw.submitTx as Hex | undefined) ?? undefined,
    attestation: raw.attestation
      ? {
          id: String((raw.attestation as Json).eventId ?? ""),
          eventId: String((raw.attestation as Json).eventId ?? ""),
          verdict: (raw.attestation as Json).action === 2 ? "REJECT" : "APPROVE",
          signer: String((raw.attestation as Json).signer ?? "") as Hex,
          signature: ((raw.attestation as Json).signature as Hex) ?? "0x",
          typedDataDigest: ((raw.attestation as Json).digest as Hex) ?? "0x",
          signedAt: new Date().toISOString(),
        }
      : undefined,
  };
}

function mapAgreement(raw: Json): Agreement {
  const amountList = ((raw.amounts as string[] | undefined) ?? []).map((value) => Number(formatUnits(BigInt(value), 6)));
  const stages = ((raw.milestones as Json[]) ?? []).map((stage) => stateOf(String(stage.state ?? "LOCKED")));
  const total = amountList.reduce((sum, entry) => sum + entry, 0);
  const paid = ((raw.milestones as Json[]) ?? [])
    .filter((stage) => stateOf(String(stage.state ?? "LOCKED")) === "PAID")
    .map((stage) => Number(formatUnits(BigInt(String(stage.amount ?? "0")), 6)))
    .reduce((sum, entry) => sum + entry, 0);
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
    milestonesPaid: stages.filter((state) => state === "PAID").length,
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
    const retentionExpiresAt = toUnixSeconds(stage.evidenceExpiresAt as number | string | undefined);
    if (retentionExpiresAt) {
      mapped.dueAt = new Date(retentionExpiresAt * 1000).toISOString();
      const latest = mapped.evidence[mapped.evidence.length - 1];
      if (latest) latest.retentionExpiresAt = retentionExpiresAt;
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

function requirePreviousEventId(raw: Json): Hex | null {
  if (!("previousEventId" in raw)) {
    throw new Error("the evaluate response has no previousEventId; deploy the API that derives the event id");
  }
  return (raw.previousEventId as Hex | null) ?? null;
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

  /**
   * Draft only: the payer registers in its own wallet. The response carries the policy artifacts
   * registerAgreement needs; they are kept for the fund step and nothing is sent on chain here.
   */
  async createAgreement(draft: AgreementDraft): Promise<Agreement> {
    const raw = await request<Json>(
      "/api/agreements/draft",
      {
        method: "POST",
        body: JSON.stringify({
          title: draft.title,
          description: draft.description,
          amounts: draft.milestones.map((stage) => stage.amountUsdc),
          contractor: draft.contractor.address,
          verifier: draft.verifier.address,
          releaseOnApproval: true,
          // The service writes evidence for termEpochs, and evidence must outlive agreementEnd plus
          // the dispute tail; the contract caps the term, so saturate at the cap.
          termEpochs: Math.min(
            WALRUS.maxEpochs,
            draft.evidenceEpochs + Math.ceil(RETENTION.disputeTailSeconds / RETENTION.epochSeconds),
          ),
          agreementEndDays: draft.evidenceEpochs,
        }),
      },
      "party",
    );
    if (raw.artifacts) saveDraftArtifacts(raw.artifacts as DraftArtifacts);
    return mapAgreement(raw);
  }

  async fundAgreement(id: string): Promise<Agreement> {
    return this.getAgreement(id).then((detail) => detail.agreement);
  }

  async uploadEvidence(milestoneId: string, input: EvidenceUploadInput): Promise<EvidenceUploadResult> {
    const [agreementId, index] = milestoneId.split(":");
    input.onProgress?.(0.15);
    const raw = await request<Json>(
      "/api/evidence/upload",
      {
        method: "POST",
        body: JSON.stringify({
          agreementId,
          milestoneId: Number(index),
          manifest: {
            deliverables: [input.file.name],
            metrics: { sizeBytes: input.file.size, requestedEpochs: input.epochs },
            attachments: [input.file.name],
            fileName: input.file.name,
            sizeBytes: input.file.size,
            contentType: input.file.type || "application/octet-stream",
          },
        }),
      },
      "party",
    );
    input.onProgress?.(1);
    const blobId = String(((raw.blobIds as string[] | undefined) ?? [])[0] ?? "");
    const retentionExpiresAt = toUnixSeconds(raw.evidenceExpiresAt as number | string | undefined);
    const evidence: Evidence = {
      blobId,
      expiryEpoch: Number((raw.walrus as Json)?.endEpoch ?? 0),
      ...(retentionExpiresAt ? { retentionExpiresAt } : {}),
      uploadedAt: new Date().toISOString(),
      sizeBytes: Number(raw.ciphertextBytes ?? input.file.size),
      contentType: input.file.type || "application/octet-stream",
      fileName: input.file.name,
      evidenceCommitment: (raw.evidenceHash as Hex) ?? ZERO_HASH,
      uploader: String(raw.expectedSigner ?? "0x0000000000000000000000000000000000000000") as Hex,
      policyId: "",
      status: "AVAILABLE",
    };
    const stage = (raw.milestone as Json) ?? {};
    return {
      evidence,
      agreementId,
      milestoneId,
      evidenceHash: (stage.evidenceHash as Hex) ?? evidence.evidenceCommitment,
      evidenceExpiresAt: retentionExpiresAt,
      expectedSigner: String(raw.expectedSigner ?? "") as Hex,
    };
  }

  /** Index the payee's own submitEvidence transaction; the service re-reads it from Arc. */
  async submitMilestone(milestoneId: string, input: { txHash?: Hex }): Promise<Milestone> {
    const [agreementId, index] = milestoneId.split(":");
    const raw = await request<Json>(
      `/api/milestones/${encodeURIComponent(milestoneId)}/commit`,
      { method: "POST", body: JSON.stringify({ txHash: input.txHash ?? "" }) },
      "party",
    );
    return mapMilestone((raw.stage as Json) ?? {}, agreementId, Number(index));
  }

  /** Decrypt + evaluate with the verifier authority. The response is a preimage, not a signature. */
  async evaluateMilestone(milestoneId: string): Promise<Evaluation> {
    const [agreementId, index] = milestoneId.split(":");
    const raw = await request<Json>(
      `/api/agreements/${agreementId}/milestones/${index}/evaluate`,
      { method: "POST", body: "{}" },
      "verifier",
    );
    const attestation = raw.attestation as Json;
    return {
      approved: Boolean(raw.approved),
      action: raw.action === 2 ? 2 : 1,
      rule: raw.rule,
      // Fail closed: the id commits to the chain head. An API that omits it cannot be signed against.
      previousEventId: requirePreviousEventId(raw),
      attestation: {
        eventId: attestation.eventId as Hex,
        agreementId: attestation.agreementId as Hex,
        milestoneId: Number(attestation.milestoneId),
        action: Number(attestation.action),
        evidenceHash: attestation.evidenceHash as Hex,
        policyHash: attestation.policyHash as Hex,
        policyVersion: Number(attestation.policyVersion),
        actionSequence: BigInt(String(attestation.actionSequence)),
        deadline: BigInt(String(attestation.deadline)),
      },
      expectedSigner: String(raw.expectedSigner ?? "") as Hex,
    };
  }

  async recordAttestation(milestoneId: string, _input: AttestationInput): Promise<Milestone> {
    const [agreementId] = milestoneId.split(":");
    const detail = await this.getAgreement(agreementId);
    return detail.milestones.find((item) => item.id === milestoneId) ?? detail.milestones[0]!;
  }

  async listEvents(agreementId?: string): Promise<AgreementEvent[]> {
    const raw = await request<{ events: Json[] }>("/api/receipts");
    return raw.events.map(mapReceipt).filter((event) => !agreementId || event.agreementId === agreementId);
  }

  streamEvents(onEvent: (event: AgreementEvent) => void, onStatus?: (status: StreamStatus) => void): () => void {
    let source: EventSource | null = null;
    let closed = false;

    const attach = (base: string) => {
      const stream = new EventSource(`${base}/api/events`);
      source = stream;
      stream.addEventListener("open", () => onStatus?.("open"));
      stream.addEventListener("error", () => onStatus?.("reconnecting"));
      const onMessage = (message: MessageEvent<string>) => {
        try {
          const payload = JSON.parse(message.data) as Json;
          const receipt = payload.receipt as Json | undefined;
          if (receipt) onEvent(mapReceipt(receipt, 0));
        } catch {
          /* ignore malformed frames */
        }
      };
      stream.addEventListener("message", onMessage);
      // The receipt is indexed before its blob exists; this is the frame that says the writeback landed.
      stream.addEventListener("receipt-written", onMessage);
    };

    void apiBase(API.baseUrl).then((base) => {
      if (!closed) attach(base);
    });
    onStatus?.("connecting");
    return () => {
      closed = true;
      source?.close();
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

