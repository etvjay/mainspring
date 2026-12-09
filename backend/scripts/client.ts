/**
 * The demo is a *client*, like the console: it holds the party keys, signs every transaction itself,
 * and uses the protocol service only to draft policy, seal/store evidence, evaluate the rule and
 * index what the chain emits. If this script can run, the service cannot sign anything it needs.
 */
import { existsSync, readFileSync } from "node:fs";
import { ARC_CHAIN } from "@mainspring/shared";
import { parseUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ArcClient } from "../src/chain/arc.ts";
import { config, fromRoot } from "../src/config.ts";

export type Hex = `0x${string}`;

export interface DemoKeys {
  client: Hex;
  contractor: Hex;
  verifier: Hex;
}

export interface Draft {
  agreementId: Hex;
  expectedSigner: Hex;
  artifacts: {
    agreementId: Hex;
    policyHash: Hex;
    policyVersion: number;
    policyObjectId: string;
    commitment: Hex;
    sealPackageId: string;
    amountsHash: Hex;
    amounts: string[];
    agreementEnd: number;
    termEpochs: number;
    flags: number;
    totalEscrow: string;
    payee: Hex;
    verifier: Hex;
  };
  typedData: { digest: Hex };
}

export function loadKeys(): DemoKeys {
  const file = `${config.dataDir}/keys.json`;
  if (!existsSync(file)) throw new Error(`missing ${file}: run "pnpm seed" first`);
  return JSON.parse(readFileSync(file, "utf8")) as DemoKeys;
}

export function registryAddress(): Hex {
  const file = `${config.dataDir}/deployment.json`;
  if (process.env.REGISTRY_ADDRESS) return process.env.REGISTRY_ADDRESS as Hex;
  if (existsSync(file)) return (JSON.parse(readFileSync(file, "utf8")) as { registry: Hex }).registry;
  throw new Error("no registry address: set REGISTRY_ADDRESS or write data/deployment.json");
}

export interface ProtocolClient {
  arc: ArcClient;
  keys: DemoKeys;
  accounts: { payer: Hex; payee: Hex; verifier: Hex };
  call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<{ json: T; ms: number }>;
  draft(body: Record<string, unknown>): Promise<Draft>;
  register(draft: Draft): Promise<{ hash: Hex; gasUsed: number; approveHash?: Hex }>;
  open(agreementId: Hex, stageId: number): Promise<{ hash: Hex; gasUsed: number }>;
  evidence(
    agreementId: Hex,
    stageId: number,
    manifest: Record<string, unknown>,
  ): Promise<{ evidenceHash: Hex; evidenceExpiresAt: number; blobId: string; ciphertextBytes: number }>;
  submit(
    agreementId: Hex,
    stageId: number,
    evidenceHash: Hex,
    evidenceExpiresAt: number,
  ): Promise<{ hash: Hex; gasUsed: number }>;
  evaluate(
    agreementId: string,
    stageId: number,
  ): Promise<{
    approved: boolean;
    action: number;
    rule: { conditions: Array<{ field: string; ok: boolean }> };
    attestation: { eventId: Hex; actionSequence: string; policyHash: Hex; policyVersion: number; deadline: string };
    timings: { decryptAndEvaluateMs: number };
  }>;
  attest(
    agreementId: string,
    stageId: number,
  ): Promise<{ hash: Hex; gasUsed: number; actionSequence: bigint; approved: boolean; decryptMs: number }>;
  withdraw(): Promise<{ hash: Hex; gasUsed: number }>;
}

export function makeClient(base = process.env.BASE ?? "http://127.0.0.1:4000"): ProtocolClient {
  const keys = loadKeys();
  const arc = new ArcClient(registryAddress());
  const accounts = {
    payer: privateKeyToAccount(keys.client).address,
    payee: privateKeyToAccount(keys.contractor).address,
    verifier: privateKeyToAccount(keys.verifier).address,
  };
  const token = process.env.API_TOKEN_PARTY ?? process.env.API_TOKEN ?? "";
  const verifierToken = process.env.API_TOKEN_VERIFIER ?? process.env.API_TOKEN ?? "";

  async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<{ json: T; ms: number }> {
    const started = Date.now();
    const headers: Record<string, string> = {};
    if (body !== undefined) headers["content-type"] = "application/json";
    if (method === "POST") {
      const bearer = path.endsWith("/evaluate") ? verifierToken : token;
      if (bearer) headers["x-api-token"] = bearer;
    }
    const res = await fetch(base + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json()) as T & { error?: string };
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${json.error ?? JSON.stringify(json)}`);
    return { json, ms: Date.now() - started };
  }

  async function approveIfNeeded(total: bigint): Promise<Hex | undefined> {
    const allowance = (await arc.pub.readContract({
      address: config.arc.usdc,
      abi: [
        {
          type: "function",
          name: "allowance",
          stateMutability: "view",
          inputs: [
            { name: "owner", type: "address" },
            { name: "spender", type: "address" },
          ],
          outputs: [{ type: "uint256" }],
        },
      ] as const,
      functionName: "allowance",
      args: [accounts.payer, arc.address],
    })) as bigint;
    if (allowance >= total) return undefined;
    const approved = await arc.send(keys.client, {
      address: config.arc.usdc,
      abi: [
        {
          type: "function",
          name: "approve",
          stateMutability: "nonpayable",
          inputs: [
            { name: "spender", type: "address" },
            { name: "amount", type: "uint256" },
          ],
          outputs: [{ type: "bool" }],
        },
      ] as const,
      functionName: "approve",
      args: [arc.address, total],
    });
    return approved.hash;
  }

  return {
    arc,
    keys,
    accounts,
    call,
    async draft(body) {
      const { json } = await call<Draft>("POST", "/api/agreements/draft", {
        payer: accounts.payer,
        contractor: accounts.payee,
        verifier: accounts.verifier,
        termEpochs: 53,
        agreementEndDays: 10,
        ...body,
      });
      return json;
    },
    async register(draft) {
      // The draft returns policy amounts in USDC base units, so the payer signs exactly what was drafted.
      const { artifacts } = draft;
      const total = artifacts.amounts.reduce((sum, a) => sum + BigInt(a), 0n);
      const approveHash = await approveIfNeeded(total);
      const tx = await arc.registerAgreement(keys.client, {
        agreementId: artifacts.agreementId,
        payee: artifacts.payee,
        verifier: artifacts.verifier,
        policy: {
          policyHash: artifacts.policyHash,
          policyVersion: artifacts.policyVersion,
          termEpochs: artifacts.termEpochs,
          agreementEnd: BigInt(artifacts.agreementEnd),
          flags: artifacts.flags,
          amounts: artifacts.amounts.map((a) => BigInt(a)),
        },
      });
      return { ...tx, approveHash };
    },
    async open(agreementId, stageId) {
      return arc.openStage(keys.contractor, agreementId, stageId);
    },
    async evidence(agreementId, stageId, manifest) {
      const { json } = await call<{
        evidenceHash: Hex;
        evidenceExpiresAt: number;
        expectedSigner: Hex;
        walrus: { blobId: string; blobObjectId: string; registeredEpoch: number; endEpoch: number };
        ciphertextBytes: number;
      }>("POST", "/api/evidence/upload", { agreementId, milestoneId: stageId, manifest });
      return {
        evidenceHash: json.evidenceHash,
        evidenceExpiresAt: json.evidenceExpiresAt,
        blobId: json.walrus.blobId,
        ciphertextBytes: json.ciphertextBytes,
      };
    },
    async submit(agreementId, stageId, evidenceHash, evidenceExpiresAt) {
      const tx = await arc.submitEvidence(
        keys.contractor,
        agreementId,
        stageId,
        evidenceHash,
        BigInt(evidenceExpiresAt),
      );
      // Report the commit so the index catches up without waiting for the next poll.
      await call("POST", `/api/milestones/${agreementId}:${stageId}/commit`, { txHash: tx.hash });
      return tx;
    },
    async evaluate(agreementId, stageId) {
      const { json } = await call<{
        approved: boolean;
        action: number;
        rule: { conditions: Array<{ field: string; ok: boolean }> };
        attestation: { eventId: Hex; actionSequence: string; policyHash: Hex; policyVersion: number; deadline: string };
        timings: { decryptAndEvaluateMs: number };
      }>("POST", `/api/agreements/${agreementId}/milestones/${stageId}/evaluate`);
      return json;
    },
    async attest(agreementId, stageId) {
      const evaluated = await this.evaluate(agreementId, stageId);
      if (!/^0x[0-9a-fA-F]{64}$/.test(evaluated.attestation.policyHash)) {
        throw new Error("evaluate returned no policy hash to sign");
      }
      const tx = await arc.attest(keys.verifier, {
        eventId: evaluated.attestation.eventId,
        agreementId: agreementId as Hex,
        milestoneId: stageId,
        action: evaluated.action,
        evidenceHash:
          // The evaluated attestation is bound to the commitment the chain holds.
          (await call<{ milestones: Array<{ evidenceHash: Hex }> }>("GET", `/api/agreements/${agreementId}`)).json
            .milestones[stageId]?.evidenceHash ?? `0x${"0".repeat(64)}`,
        deadline: BigInt(evaluated.attestation.deadline),
      });
      return { ...tx, approved: evaluated.approved, decryptMs: evaluated.timings.decryptAndEvaluateMs };
    },
    async withdraw() {
      return arc.withdraw(keys.contractor);
    },
  };
}
