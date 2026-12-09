import { describe, expect, it } from "vitest";
import { retentionNote, retentionView } from "./retention";

/**
 * The stage page used to mix two clocks: a blob's Walrus end epoch (659) against the Sui epoch from
 * /api/walrus/clock (1143), so a live blob read "epoch 659 · 0 left / 0m 00s left" while the registry
 * held an expiry in 2027. These cases pin the rule that replaced it: the registry's
 * `evidenceExpiresAt` is the only clock a countdown may follow.
 */
const NOW = 1_790_000_000_000; // 2026-09-22T14:13:20Z
const NOW_SECONDS = NOW / 1000;

const registryExpiry = 1_801_000_000; // 2027-01-31T21:46:40Z

describe("evidence retention", () => {
  it("counts down to the registry's expiry", () => {
    // 127 days from NOW is 127 epochs, and the blob's storage runs to epoch 1270 from 1143.
    const view = retentionView({ retentionExpiresAt: registryExpiry, expiryEpoch: 1270 }, 1143, NOW);
    expect(view.source).toBe("registry");
    expect(view.expiresAt?.getTime()).toBe(registryExpiry * 1000);
    expect(view.storageEpoch).toBe(1270);
    expect(view.disagrees).toBe(false);
  });

  it("normalises the legacy millisecond value the chain still holds", () => {
    const view = retentionView({ retentionExpiresAt: registryExpiry * 1000, expiryEpoch: 1270 }, 1143, NOW);
    expect(view.registrySeconds).toBe(registryExpiry);
    expect(view.expiresAt?.getTime()).toBe(registryExpiry * 1000);
  });

  it("keeps the countdown on the registry when the storage epoch says zero left", () => {
    // The reported page: endEpoch 659 is a Walrus epoch, currentEpoch 1143 is the Sui epoch.
    const view = retentionView({ retentionExpiresAt: registryExpiry, expiryEpoch: 659 }, 1143, NOW);
    expect(view.storageRemainingEpochs).toBe(0);
    expect(view.expiresAt?.getTime()).toBe(registryExpiry * 1000);
    expect(view.disagrees).toBe(true);
    const note = retentionNote(view);
    expect(note).toMatch(/registry's retention floor/);
    expect(note).toMatch(/storage epoch 659 disagrees/i);
  });

  it("says so instead of inventing a countdown when no registry expiry is indexed", () => {
    const view = retentionView({ expiryEpoch: 659 }, 1143, NOW);
    expect(view.source).toBe("none");
    expect(view.expiresAt).toBeNull();
    expect(retentionNote(view)).toMatch(/no countdown is shown/i);
  });

  it("does not treat a day of rounding as a disagreement", () => {
    const view = retentionView({ retentionExpiresAt: NOW_SECONDS + 10 * 86_400, expiryEpoch: 153 }, 143, NOW);
    expect(view.disagrees).toBe(false);
  });
});
