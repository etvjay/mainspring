import { API } from "@/config";
import type {
  Agreement,
  AgreementDetail,
  AgreementDraft,
  AgreementEvent,
  ApiClient,
  Attestation,
  DecisionInput,
  EvidenceUploadInput,
  EvidenceUploadResult,
  Hex,
  Milestone,
  StreamStatus,
  WalrusClock,
} from "@/lib/api/types";
import { ApiError } from "@/lib/api/types";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API.baseUrl}${path}`, {
      ...init,
      headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    });
  } catch {
    throw new ApiError("The protocol API is unreachable. Check the backend and try again.", "network_error");
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as
      | { error?: { message?: string; code?: string }; message?: string }
      | null;
    throw new ApiError(
      body?.error?.message ?? body?.message ?? `Request failed with ${response.status}`,
      body?.error?.code ?? "api_error",
      response.status,
    );
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

class HttpApiClient implements ApiClient {
  readonly mode = "http" as const;

  listAgreements() {
    return request<Agreement[]>("/agreements");
  }

  getAgreement(id: string) {
    return request<AgreementDetail>(`/agreements/${id}`);
  }

  createAgreement(draft: AgreementDraft) {
    return request<Agreement>("/agreements", { method: "POST", body: JSON.stringify(draft) });
  }

  signAgreement(id: string, signature?: Hex) {
    return request<Agreement>(`/agreements/${id}/sign`, {
      method: "POST",
      body: JSON.stringify({ signature }),
    });
  }

  fundAgreement(id: string, input: { txHash?: Hex }) {
    return request<Agreement>(`/agreements/${id}/fund`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  uploadEvidence(milestoneId: string, input: EvidenceUploadInput): Promise<EvidenceUploadResult> {
    return new Promise((resolve, reject) => {
      const form = new FormData();
      form.append("file", input.file);
      form.append("epochs", String(input.epochs));
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `${API.baseUrl}/milestones/${milestoneId}/evidence`);
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) input.onProgress?.(event.loaded / event.total);
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          input.onProgress?.(1);
          resolve(JSON.parse(xhr.responseText) as EvidenceUploadResult);
        } else {
          let message = `Upload failed with ${xhr.status}`;
          try {
            const body = JSON.parse(xhr.responseText) as { error?: { message?: string } };
            message = body.error?.message ?? message;
          } catch {
            /* keep default */
          }
          reject(new ApiError(message, "upload_failed", xhr.status));
        }
      };
      xhr.onerror = () =>
        reject(new ApiError("Upload lost its connection to the API.", "network_error"));
      xhr.send(form);
    });
  }

  submitMilestone(milestoneId: string, input: { txHash?: Hex }) {
    return request<Milestone>(`/milestones/${milestoneId}/submit`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  decideMilestone(milestoneId: string, input: DecisionInput) {
    return request<Milestone>(`/milestones/${milestoneId}/decision`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  listEvents(agreementId?: string) {
    const query = agreementId ? `?agreementId=${encodeURIComponent(agreementId)}` : "";
    return request<AgreementEvent[]>(`/events${query}`);
  }

  streamEvents(
    onEvent: (event: AgreementEvent) => void,
    onStatus?: (status: StreamStatus) => void,
  ): () => void {
    const source = new EventSource(`${API.baseUrl}/events`);
    let retries = 0;
    const open = () => onStatus?.("open");
    const error = () => {
      retries += 1;
      onStatus?.("reconnecting");
      if (retries > 6) {
        source.close();
        onStatus?.("closed");
      }
    };
    source.addEventListener("open", open);
    source.addEventListener("error", error);
    source.addEventListener("message", (message) => {
      try {
        onEvent(JSON.parse((message as MessageEvent<string>).data) as AgreementEvent);
      } catch {
        /* ignore malformed frames */
      }
    });
    onStatus?.("connecting");
    return () => {
      source.removeEventListener("open", open);
      source.removeEventListener("error", error);
      source.close();
      onStatus?.("closed");
    };
  }

  getAttestation(eventId: string) {
    return request<Attestation | null>(`/attestations/${eventId}`);
  }

  getWalrusClock() {
    return request<WalrusClock>("/walrus/clock");
  }
}

export const httpApi = new HttpApiClient();
