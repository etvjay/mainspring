import type { Milestone } from "@/lib/api/types";

/**
 * A stage is addressable three ways: the composite id the API returns
 * (`0xagreement:0`), the bare index a person types or another console links to
 * (`0`), and the composite built from the param prefix. Every route resolves
 * through here so a link never depends on which shape produced it.
 */
export function findStage(milestones: Milestone[], agreementId: string, stageId: string) {
  return milestones.find(
    (item) => item.id === stageId || String(item.index) === stageId || item.id === `${agreementId}:${stageId}`,
  );
}
