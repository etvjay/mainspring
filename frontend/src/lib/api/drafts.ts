/**
 * Draft artifacts from POST /api/agreements/draft, which the backend does not store on the
 * agreement record. Kept in sessionStorage so the fund step survives a reload of the detail page
 * without ever writing policy data to a durable store.
 */
import type { DraftArtifacts } from "@/lib/api/types";

const KEY = "mainspring.draft-artifacts";

function read(): Record<string, DraftArtifacts> {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? "{}") as Record<string, DraftArtifacts>;
  } catch {
    return {};
  }
}

export function saveDraftArtifacts(artifacts: DraftArtifacts): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ ...read(), [artifacts.agreementId]: artifacts }));
  } catch {
    /* storage disabled: the fund step falls back to the agreement record */
  }
}

export function loadDraftArtifacts(agreementId: string): DraftArtifacts | null {
  return read()[agreementId] ?? null;
}
