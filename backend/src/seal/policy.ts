import type { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Transaction } from "@mysten/sui/transactions";
import { config } from "../config.ts";
import type { SealRegistry } from "./principal.ts";

/**
 * Create the per-agreement Seal policy object: `seal_approve` requires the ciphertext identity to
 * equal `commitment` and the caller to be a member. The creator is added to the member set by the
 * Move policy itself, which is why the writer key can always read back what it sealed.
 *
 * One package for every agreement, one object per agreement ([ADR 0001](../../../docs/adr/0001-single-seal-policy-package.md)).
 */
export async function createSealPolicy(
  seal: SealRegistry,
  keypair: Ed25519Keypair,
  commitment: Uint8Array,
  members: string[],
): Promise<string> {
  if (commitment.length !== 32) throw new Error("seal policy commitment must be 32 bytes");
  if (!config.sui.packageId) {
    throw new Error(`Seal is not available on ${config.sui.network}: ${config.sui.unavailableReason}`);
  }
  const tx = new Transaction();
  tx.moveCall({
    target: `${config.sui.packageId}::policy::new_policy`,
    arguments: [tx.pure.vector("u8", Array.from(commitment)), tx.pure.vector("address", members)],
  });
  // The measured cost of this call is 4,321,200 mist (computation 1,000,000 + storage 3,321,200 at
  // the 1000 mist reference price). The budget was 80_000_000, which the node refuses outright
  // whenever the writer holds less than it — so a writer with 0.005 SUI could not draft at all.
  tx.setGasBudget(10_000_000n);
  const result = (await seal.suiClient.core.signAndExecuteTransaction({
    transaction: tx,
    signer: keypair,
    include: { effects: true, objectTypes: true },
  })) as unknown as {
    Transaction?: {
      effects?: {
        changedObjects?: Array<{ objectId: string; idOperation?: string; outputOwner?: { $kind?: string } }>;
      };
    };
  };
  const changed = result.Transaction?.effects?.changedObjects ?? [];
  const created = changed.find((c) => c.outputOwner?.$kind === "Shared" || c.idOperation === "Created");
  if (!created) throw new Error("could not determine EvidencePolicy object id");
  return created.objectId;
}
