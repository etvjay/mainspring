/**
 * One SealClient per principal, enforced by construction.
 *
 * The SealClient type is never exported from this module and the registry refuses to decrypt
 * unless the capability it hands out was minted for that exact principal. Seal caches derived
 * keys per (key server, identity), so a shared instance lets one principal decrypt another's
 * ciphertext without the onchain policy being re-evaluated.
 */
import { NETWORKS } from "@mainspring/shared";
import { SealClient, SessionKey } from "@mysten/seal";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import type { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Transaction } from "@mysten/sui/transactions";
import { type SuiNetwork, config } from "../config.ts";

export interface DecryptRequest {
  principalAddress: string;
  encryptedObject: Uint8Array;
  packageId: string;
  commitment: Uint8Array;
  policyObjectId: string;
  keypair: Ed25519Keypair;
}

export class SealCapabilityError extends Error {}

export class SealRegistry {
  readonly suiClient: SuiGrpcClient;
  /**
   * The network this client reads Seal objects and key servers on. It is testnet because the policy
   * package is a testnet package; storage has its own client and its own network.
   */
  readonly network: SuiNetwork;
  private readonly clients = new Map<string, SealClient>();
  private readonly owners = new WeakMap<SealClient, string>();
  private readonly tokens = new WeakMap<SealClient, symbol>();

  constructor(suiClient?: SuiGrpcClient) {
    this.suiClient = suiClient ?? new SuiGrpcClient({ network: config.sui.network, baseUrl: config.sui.rpc });
    this.network = config.sui.network;
  }

  private clientFor(principalAddress: string): SealClient {
    const key = principalAddress.toLowerCase();
    const existing = this.clients.get(key);
    if (existing) return existing;
    const client = new SealClient({
      suiClient: this.suiClient as never,
      serverConfigs: config.sui.keyServerIds.map((objectId) => ({ objectId, weight: 1 })),
      verifyKeyServers: false,
      timeout: 30_000,
    });
    this.owners.set(client, key);
    this.clients.set(key, client);
    return client;
  }

  /** Test seam: an opaque token that is identical only for the same principal's client. */
  tokenFor(principalAddress: string): symbol {
    const client = this.clientFor(principalAddress);
    let token = this.tokens.get(client);
    if (!token) {
      token = Symbol(principalAddress.toLowerCase());
      this.tokens.set(client, token);
    }
    return token;
  }

  async encrypt(params: {
    packageId: string;
    identity: `0x${string}`;
    data: Uint8Array;
    threshold?: number;
  }): Promise<Uint8Array> {
    // Encryption is client-side and principal-free; any one writer client will do.
    const client = this.clientFor("__writer__");
    const { encryptedObject } = await client.encrypt({
      threshold: params.threshold ?? NETWORKS[config.sui.network].seal.threshold,
      packageId: params.packageId,
      id: params.identity,
      data: params.data,
    });
    return encryptedObject;
  }

  async decrypt(req: DecryptRequest): Promise<Uint8Array> {
    const key = req.principalAddress.toLowerCase();
    const client = this.clientFor(key);
    if (this.owners.get(client) !== key) throw new SealCapabilityError("seal: capability/principal mismatch");

    const sessionKey = await SessionKey.create({
      address: req.keypair.toSuiAddress(),
      packageId: req.packageId,
      ttlMin: 10,
      suiClient: this.suiClient as never,
    });
    const { signature } = await req.keypair.signPersonalMessage(sessionKey.getPersonalMessage());
    await sessionKey.setPersonalMessageSignature(signature);

    const tx = new Transaction();
    tx.moveCall({
      target: `${req.packageId}::policy::seal_approve`,
      arguments: [tx.pure.vector("u8", Array.from(req.commitment)), tx.object(req.policyObjectId)],
    });
    const txBytes = await tx.build({ client: this.suiClient as never, onlyTransactionKind: true });
    return client.decrypt({ data: req.encryptedObject, sessionKey, txBytes });
  }
}
