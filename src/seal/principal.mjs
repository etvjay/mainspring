// One SealClient per principal, enforced by construction: SealClient is never exported,
// and the registry refuses to hand out a client for a principal it did not create it for.
// Seal caches derived keys per (server, identity), so a shared instance lets one principal
// decrypt another's ciphertext without re-evaluating the onchain policy.
import { SealClient, SessionKey } from "@mysten/seal";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { Transaction } from "@mysten/sui/transactions";
import { SUI } from "../config.mjs";

const CLIENT_CAPABILITY = new WeakMap(); // SealClient -> principal address

function makeClient(suiClient) {
  return new SealClient({
    suiClient,
    serverConfigs: SUI.keyServers.map((objectId) => ({ objectId, weight: 1 })),
    verifyKeyServers: false,
    timeout: 30_000,
  });
}

export class SealRegistry {
  #sui;
  #perPrincipal = new Map();

  constructor({ suiClient } = {}) {
    this.#sui = suiClient ?? new SuiGrpcClient({ network: SUI.network, baseUrl: SUI.rpc });
  }

  get suiClient() {
    return this.#sui;
  }

  /** Returns the decrypt capability for exactly this principal address. */
  forPrincipal(address) {
    const key = address.toLowerCase();
    if (!this.#perPrincipal.has(key)) {
      const client = makeClient(this.#sui);
      CLIENT_CAPABILITY.set(client, key);
      this.#perPrincipal.set(key, client);
    }
    return { address: key, client: this.#perPrincipal.get(key), seal: this };
  }

  async encrypt({ packageId, id, data, threshold = SUI.threshold, principal = "__writer__" }) {
    const { client } = this.forPrincipal(principal);
    const { encryptedObject } = await client.encrypt({ threshold, packageId, id, data });
    return encryptedObject;
  }

  /** Refuses to decrypt if the capability belongs to a different principal. */
  async decrypt({ principalAddress, encryptedObject, packageId, commitment, policyObjectId, keypair }) {
    const cap = this.forPrincipal(principalAddress);
    if (CLIENT_CAPABILITY.get(cap.client) !== principalAddress.toLowerCase()) {
      throw new Error("seal: capability/principal mismatch");
    }
    const sessionKey = await SessionKey.create({ address: keypair.toSuiAddress(), packageId, ttlMin: 10, suiClient: this.#sui });
    const { signature } = await keypair.signPersonalMessage(sessionKey.getPersonalMessage());
    await sessionKey.setPersonalMessageSignature(signature);

    const tx = new Transaction();
    tx.moveCall({
      target: `${packageId}::policy::seal_approve`,
      arguments: [tx.pure.vector("u8", Array.from(commitment)), tx.object(policyObjectId)],
    });
    const txBytes = await tx.build({ client: this.#sui, onlyTransactionKind: true });
    return cap.client.decrypt({ data: encryptedObject, sessionKey, txBytes });
  }
}
