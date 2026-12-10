import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Receipt } from "@mainspring/shared";
import { describe, expect, it } from "vitest";
import { Store } from "../src/store/index.js";

const receipt = (eventId: string): Receipt => ({
  eventId: eventId as `0x${string}`,
  agreementId: "0x01",
  milestoneId: 0,
  action: 1,
  evidenceHash: "0x02",
  actionSequence: 2,
  timestamp: 1_796_000_000,
  blockNumber: 10,
  logIndex: 1,
  txHash: "0x03",
});

describe("Store", () => {
  it("appends a receipt exactly once under duplicate delivery", () => {
    const store = new Store(mkdtempSync(join(tmpdir(), "store-")));
    const first = store.appendReceipt(receipt("0xaa"));
    const second = store.appendReceipt(receipt("0xaa"));
    expect(first.applied).toBe(true);
    expect(second.applied).toBe(false);
    expect(store.receipts()).toHaveLength(1);
  });

  it("links receipts into a chain", () => {
    const store = new Store(mkdtempSync(join(tmpdir(), "store-")));
    store.appendReceipt(receipt("0xaa"));
    store.appendReceipt(receipt("0xbb"));
    const [first, second] = store.receipts();
    expect(first?.prev).toBeNull();
    expect(second?.prev).toBe("0xaa");
  });

  it("persists cursors across instances so a restart resumes", () => {
    const dir = mkdtempSync(join(tmpdir(), "store-"));
    const store = new Store(dir);
    store.setCursors({
      sui: { cursorToken: "token", checkpoint: "415817896", eventIndex: 0 },
      arc: { chainId: 5042002, blockNumber: 123, logIndex: 0 },
    });
    const reopened = new Store(dir);
    expect(reopened.cursors().sui?.checkpoint).toBe("415817896");
    expect(reopened.cursors().arc?.blockNumber).toBe(123);
  });

  it("stores a rubric by its hash and returns it across a restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "store-"));
    const hash = `0x${"ab".repeat(32)}`;
    const rubric = {
      version: 1 as const,
      clauses: [
        {
          id: "c1" as const,
          source: "The client accepts the handover.",
          kind: "acceptance" as const,
          threshold: 1,
          evidence: { fileTypes: [], eventTypes: [] },
          check: { by: "client" },
        },
      ],
    };
    new Store(dir).putRubric(hash, rubric);
    expect(new Store(dir).getRubric(hash.toUpperCase().replace("0X", "0x"))).toEqual(rubric);
    // An agreement whose policy was not compiled has no rubric, and that is not an error.
    expect(new Store(dir).getRubric(`0x${"cd".repeat(32)}`)).toBeNull();
    expect(new Store(dir).getRubric(null)).toBeNull();
  });

  it("records writeback once per receipt", () => {
    const store = new Store(mkdtempSync(join(tmpdir(), "store-")));
    expect(store.hasWriteback("0xaa")).toBe(false);
    store.setWriteback("0xaa", { blobId: "blob", blobObjectId: "obj", endEpoch: 659 });
    expect(store.hasWriteback("0xaa")).toBe(true);
  });
});
