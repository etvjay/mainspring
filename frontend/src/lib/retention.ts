import { toUnixSeconds } from "@mainspring/shared";
import { WALRUS } from "@/config";
import type { Evidence } from "@/lib/api/types";

/**
 * Retention as the page must show it.
 *
 * The registry's `evidenceExpiresAt` is the normative floor: unix seconds, validated on chain against
 * `block.timestamp` and `agreementEnd + DISPUTE_TAIL`. The Walrus end epoch is storage metadata in a
 * different counter from the Sui epoch `/api/walrus/clock` reports, so subtracting one from the other
 * is how a live blob came to read "epoch 659 · 0 left" while the registry still held a 2027 expiry.
 * Only the registry timestamp may drive a countdown; the storage epoch is shown as detail and, when
 * the two cannot describe the same moment, the page says which one it is showing.
 */
export interface RetentionView {
  /** Unix seconds the registry holds, or null when nothing on chain has recorded one. */
  registrySeconds: number | null;
  /** The moment the countdown targets. Never derived from a storage epoch. */
  expiresAt: Date | null;
  /** Walrus storage epoch, in Walrus's own counter. Supplementary only. */
  storageEpoch: number | null;
  /** Which clock the countdown follows, for the label the page prints. */
  source: "registry" | "none";
  /** True when the storage epoch and the registry floor cannot be describing the same moment. */
  disagrees: boolean;
  /** The storage epoch's own count, for the supplementary line. Null when no clock is known. */
  storageRemainingEpochs: number | null;
}

/** A tolerance of two epochs: rounding at a day boundary is not a disagreement worth reporting. */
const EPOCH_TOLERANCE = 2;

export function retentionView(
  evidence: Pick<Evidence, "retentionExpiresAt" | "expiryEpoch">,
  currentEpoch: number,
  nowMs: number = Date.now(),
): RetentionView {
  const registrySeconds = evidence.retentionExpiresAt ? toUnixSeconds(evidence.retentionExpiresAt) || null : null;
  const storageEpoch = evidence.expiryEpoch > 0 ? evidence.expiryEpoch : null;
  const storageRemainingEpochs =
    storageEpoch !== null && currentEpoch > 0 ? Math.max(0, storageEpoch - currentEpoch) : null;
  const registryRemainingEpochs =
    registrySeconds === null ? null : Math.round((registrySeconds * 1000 - nowMs) / (WALRUS.epochSeconds * 1000));
  const disagrees =
    registryRemainingEpochs !== null &&
    storageRemainingEpochs !== null &&
    Math.abs(registryRemainingEpochs - storageRemainingEpochs) > EPOCH_TOLERANCE;
  return {
    registrySeconds,
    expiresAt: registrySeconds === null ? null : new Date(registrySeconds * 1000),
    storageEpoch,
    source: registrySeconds === null ? "none" : "registry",
    disagrees,
    storageRemainingEpochs,
  };
}

/**
 * One sentence under the row saying which clock is on screen. The page never leaves the reader to
 * guess whether the countdown came from the registry or from Walrus storage metadata.
 */
export function retentionNote(view: RetentionView): string {
  const basis =
    view.source === "registry"
      ? "The countdown follows the registry's retention floor (evidenceExpiresAt, unix seconds); the Walrus storage epoch is storage metadata and does not drive it."
      : "No registry expiry is indexed for this evidence, so no countdown is shown. The Walrus storage epoch is storage metadata, not a retention deadline.";
  if (!view.disagrees) return basis;
  const epoch = view.storageEpoch === null ? "the storage epoch" : `Walrus storage epoch ${view.storageEpoch}`;
  return `${basis} ${epoch} disagrees with the registry floor, so the registry is what this row shows.`;
}
