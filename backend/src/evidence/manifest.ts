import type { DeclaredCitation, EvidenceManifest, SourcedEnvelope } from "@mainspring/shared";
import { keccak256, toHex } from "viem";

export function buildManifest(input: {
  agreementId: `0x${string}`;
  milestoneId: number;
  submittedBy: string;
  deliverables: string[];
  metrics?: Record<string, number | string>;
  attachments?: string[];
  /** Rubric evidence: the citations and external events a compiled policy settles against. */
  citations?: DeclaredCitation[];
  sourcedEvents?: SourcedEnvelope[];
  /** Defaults to now; a CI run pins the commit timestamp so the same commit hashes identically. */
  submittedAt?: string;
}): EvidenceManifest {
  return {
    version: 1,
    agreementId: input.agreementId,
    milestoneId: input.milestoneId,
    submittedBy: input.submittedBy,
    submittedAt: input.submittedAt ?? new Date().toISOString(),
    deliverables: input.deliverables,
    metrics: input.metrics ?? {},
    attachments: input.attachments ?? [],
    // Present only when the policy was compiled from prose; both are covered by the commitment,
    // so a citation cannot be swapped after the payee committed the evidence.
    ...(input.citations ? { citations: input.citations } : {}),
    ...(input.sourcedEvents ? { sourcedEvents: input.sourcedEvents } : {}),
  };
}

export function manifestBytes(manifest: EvidenceManifest): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(manifest));
}

export function evidenceHashOf(manifest: EvidenceManifest): `0x${string}` {
  return keccak256(toHex(JSON.stringify(manifest)));
}
