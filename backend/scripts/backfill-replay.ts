/**
 * Replays the registry from a block into a scratch DATA_DIR, unattended, and reports what it recovered.
 *
 *   DATA_DIR=/tmp/replay node --experimental-transform-types backend/scripts/backfill-replay.ts
 *   FROM=76385490 DATA_DIR=/tmp/replay node --experimental-transform-types backend/scripts/backfill-replay.ts
 *
 * It is the same code path the service runs (`Subscriber.pollArc`), pointed at a throwaway store, so it
 * measures the real replay — rate limits and all — without touching a live instance. The writer is stubbed
 * so a replay does not spend WAL; the scheduling under test is the RPC.
 *
 * It imports the registry from `@mainspring/shared`, so on a fresh clone build that first:
 * `pnpm --filter @mainspring/shared build` (as every backend script that imports it does).
 */
import { REGISTRY_ADDRESS } from "@mainspring/shared";
import { ArcClient } from "../src/chain/arc.ts";
import { Subscriber } from "../src/events/subscriber.ts";
import { Store } from "../src/store/index.ts";

const store = new Store(process.env.DATA_DIR!);
// A stub writer keeps the replay from spending WAL; the scheduling under test is the RPC, not Walrus.
let stubbed = 0;
const walrus = {
  write: async () => ({
    blobId: `stub-${++stubbed}`,
    blobObjectId: "0x0",
    endEpoch: 12,
    registeredEpoch: 7,
  }),
} as never;
const registry = (process.env.REGISTRY ?? REGISTRY_ADDRESS) as `0x${string}`;
const subscriber = new Subscriber({ arc: new ArcClient(registry), walrus, store });

const from = BigInt(process.env.FROM ?? "76385490");
store.setCursors({ ...store.cursors(), arc: { chainId: 5042002, blockNumber: Number(from - 1n), logIndex: 0 } });

const started = Date.now();
let passes = 0;
let applied = 0;
for (;;) {
  const result = await subscriber.pollArc();
  passes++;
  applied += result.applied;
  if (result.caughtUp || passes > 400) break;
}
const health = subscriber.health();
const agreements = store.listAgreements();
console.log(
  JSON.stringify(
    {
      ms: Date.now() - started,
      passes,
      applied,
      caughtUp: BigInt(store.cursors().arc!.blockNumber) >= BigInt(health.lastArcBlock ?? 0),
      cursor: store.cursors().arc,
      receipts: health.receipts,
      agreements: agreements.length,
      throttled: health.arcThrottled,
      errors: health.errors,
      lastError: health.lastError,
      demoAgreement: agreements.some(
        (a) => a.agreementId === "0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505",
      ),
    },
    null,
    1,
  ),
);
