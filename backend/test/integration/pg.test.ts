import type { Receipt } from "@mainspring/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PgStore } from "../../src/store/pg.js";

const url = process.env.DATABASE_URL;
const suite = url ? describe : describe.skip;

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

suite("PgStore", () => {
  let store: PgStore;

  beforeAll(async () => {
    await PgStore.migrate(url as string);
    store = new PgStore(url as string);
  });

  afterAll(async () => {
    await store.close();
  });

  it("applies migrations to a clean database", async () => {
    const applied = await PgStore.migrate(url as string);
    expect(applied).toContain("001_init.sql");
  });

  it("appends a replayed receipt exactly once", async () => {
    const id = `0x${Date.now()}`;
    const first = await store.appendReceipt(receipt(id));
    const second = await store.appendReceipt(receipt(id));
    expect(first.applied).toBe(true);
    expect(second.applied).toBe(false);
  });

  it("persists cursors", async () => {
    await store.setCursors({
      sui: { cursorToken: "t", checkpoint: "9", eventIndex: 0 },
      arc: { chainId: 5042002, blockNumber: 5, logIndex: 0 },
    });
    const cursors = await store.cursors();
    expect(cursors.arc?.blockNumber).toBe(5);
  });

  it("records writeback once", async () => {
    const id = `0xw${Date.now()}`;
    await store.setWriteback(id, { blobId: "b", blobObjectId: "o", endEpoch: 659 });
    expect(await store.hasWriteback(id)).toBe(true);
  });
});
