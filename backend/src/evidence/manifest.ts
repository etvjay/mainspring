import type { EvidenceManifest } from "@mainspring/shared";
import { keccak256, toHex } from "viem";

export function buildManifest(input: {
  agreementId: `0x${string}`;
  milestoneId: number;
  submittedBy: string;
  deliverables: string[];
  metrics?: Record<string, number | string>;
  attachments?: string[];
}): EvidenceManifest {
  return {
    version: 1,
    agreementId: input.agreementId,
    milestoneId: input.milestoneId,
    submittedBy: input.submittedBy,
    submittedAt: new Date().toISOString(),
    deliverables: input.deliverables,
    metrics: input.metrics ?? {},
    attachments: input.attachments ?? [],
  };
}

export function manifestBytes(manifest: EvidenceManifest): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(manifest));
}

export function evidenceHashOf(manifest: EvidenceManifest): `0x${string}` {
  return keccak256(toHex(JSON.stringify(manifest)));
}
