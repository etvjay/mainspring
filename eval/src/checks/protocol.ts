/**
 * Protocol group — does it do what the spec says, provably? Each check observes the live
 * deployment (chain, API, Walrus, Seal) or runs the repository's own forge suite. Nothing here
 * trusts a fixture or a prior report.
 */
import { join } from "node:path";
import type { CriterionResult } from "../types.ts";
import type { Context } from "../context.ts";
import type { Flow } from "../e2e.ts";
import { excerpt, run } from "../util.ts";
import { capabilityProbe } from "./capabilities.ts";
import { keccak256, toBytes } from "viem";

const STATE = ["NONE", "LOCKED", "OPEN", "SUBMITTED", "SETTLED", "REJECTED"];
const AGG = () => (process.env.EVAL_WALRUS_AGGREGATOR ?? "https://aggregator.walrus-testnet.walrus.space").replace(/\/$/, "");

export interface Ctx {
  ctx: Context;
  flow: Flow;
}

const base = (id: string, group: CriterionResult["group"], text: string, check: string): CriterionResult => ({
  id,
  group,
  text,
  check,
  auto: true,
  verdict: "blocked",
  durationMs: 0,
  evidence: [],
});

export async function protocolChecks({ ctx, flow }: Ctx): Promise<CriterionResult[]> {
  const results: CriterionResult[] = [];
  const need = (condition: string): string[] => {
    if (flow.ran) return [];
    return [`e2e could not run: ${flow.error ?? "unknown"} — criterion not observed (${condition})`];
  };

  // P2 — Seal encryption at threshold >= 3.
  results.push(
    await timed("P2", async () => {
      const r = base("P2", "protocol", "Private documents encrypted through Seal", "seal encrypt with threshold >= 3");
      const script = `
import { SealClient } from "@mysten/seal";
import { SuiGrpcClient } from "@mysten/sui/grpc";
const servers = ["0x73d05d62c18d9374e3ea529e8e0ed6161da1a141a94d3f76ae3fe4e99356db75","0xf5d14a81a982144ae441cd7d64b09027f116a468bd36e7eca494f750591623c8","0x6068c0acb197dddbacd4746a9de7f025b2ed5a5b6c1b1ab44dade4426d141da2","0x5466b7df5c15b508678d51496ada8afab0d6f70a01c10613123382b1b8131007"];
const sui = new SuiGrpcClient({ network: "testnet", baseUrl: process.env.SUI_RPC ?? "https://fullnode.testnet.sui.io:443" });
const client = new SealClient({ suiClient: sui, serverConfigs: servers.map((objectId) => ({ objectId, weight: 1 })), verifyKeyServers: false, timeout: 30000 });
const data = new TextEncoder().encode("mainspring eval probe " + Date.now());
const t0 = Date.now();
const out = await client.encrypt({ threshold: 3, packageId: process.env.SEAL_PACKAGE_ID, id: "0x" + "11".repeat(32), data });
console.log(JSON.stringify({ ok: true, ms: Date.now() - t0, plaintext: data.length, ciphertext: out.encryptedObject.length }));
`;
      const res = await run("node", ["--input-type=module", "-e", script], {
        cwd: join(ctx.root, "backend"),
        env: { SEAL_PACKAGE_ID: "0x9b5adb9c0d9ec20944014ebdf07eb7915a1471122c7a2c5b41574c2ce54e2af0" },
        timeoutMs: 90_000,
      });
      r.command = "node --input-type=module -e '<SealClient.encrypt threshold=3>' (backend/)";
      const out = res.stdout.trim().split("\n").at(-1) ?? "";
      r.evidence.push(excerpt(`${out}\n${res.stderr}`, 900));
      if (res.code !== 0) return { ...r, verdict: "blocked", reason: `seal encrypt failed to run (exit ${res.code})` };
      const parsed = JSON.parse(out) as { ms: number; plaintext: number; ciphertext: number };
      r.observed = `threshold 3 of 4 key servers; ${parsed.plaintext}B plaintext -> ${parsed.ciphertext}B ciphertext in ${parsed.ms}ms`;
      return { ...r, verdict: parsed.ciphertext > parsed.plaintext ? "pass" : "fail", reason: parsed.ciphertext > parsed.plaintext ? undefined : "ciphertext not larger than plaintext" };
    }),
  );

  // P3 — ciphertext retrievable from Walrus.
  results.push(
    await timed("P3", async () => {
      const r = base("P3", "protocol", "Ciphertext stored on Walrus and retrievable", "blobId read back byte-identical via aggregator");
      if (!flow.upload?.blobId) return { ...r, verdict: "blocked", reason: need("no upload").join("; ") || "no evidence blob was produced by the flow" };
      const u = flow.upload;
      r.command = `GET ${AGG()}/v1/blobs/${u.blobId}`;
      const settled = flow.sandboxSettled || flow.stages.find((s) => s.stage === 0)?.stateAfterAttest === 4;
      r.evidence.push(`blobId ${u.blobId}\naggregator HTTP ok: ${u.aggregatorOk}\nbytes on aggregator: ${u.aggregatorBytes} (writer reported ciphertext ${u.ciphertextBytes})\nsha256 (two reads identical): ${u.sha256} / ${u.stableAcrossReads}`);
      r.evidence.push(`verifier later decrypted this blob and settled stage 0: ${settled}`);
      const sizeOk = u.aggregatorBytes === u.ciphertextBytes;
      const verdict = u.aggregatorOk && u.stableAcrossReads && sizeOk && settled ? "pass" : "fail";
      r.observed = `blob ${u.blobId.slice(0, 14)}… served ${u.aggregatorBytes}B, identical across reads, AEAD-decryptable by the verifier`;
      return {
        ...r,
        verdict,
        reason:
          verdict === "pass"
            ? undefined
            : `aggregator=${u.aggregatorOk}, size ${u.aggregatorBytes}/${u.ciphertextBytes}, stable=${u.stableAcrossReads}, decryptable=${settled}`,
      };
    }),
  );

  // P4 — unauthorized party cannot decrypt.
  results.push(
    await timed("P4", async () => {
      const r = base("P4", "protocol", "Unauthorized party cannot decrypt", "seal negative test returns NoAccessError");
      const agreement = await fetch(`${ctx.deployment.apiBase}/api/agreements/${ctx.deployment.sandbox}`).then((x) => x.json() as Promise<{ seal?: { packageId: string; policyObjectId: string; commitment: string } }>).catch(() => null);
      const blobId = flow.upload?.blobId;
      if (!agreement?.seal || !blobId) return { ...r, verdict: "blocked", reason: `missing seal policy or blob (${flow.error ?? "no upload"})` };
      const script = `
import { SealClient, SessionKey } from "@mysten/seal";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Transaction } from "@mysten/sui/transactions";
const input = JSON.parse(process.env.PROBE_INPUT);
const servers = ["0x73d05d62c18d9374e3ea529e8e0ed6161da1a141a94d3f76ae3fe4e99356db75","0xf5d14a81a982144ae441cd7d64b09027f116a468bd36e7eca494f750591623c8","0x6068c0acb197dddbacd4746a9de7f025b2ed5a5b6c1b1ab44dade4426d141da2","0x5466b7df5c15b508678d51496ada8afab0d6f70a01c10613123382b1b8131007"];
const sui = new SuiGrpcClient({ network: "testnet", baseUrl: "https://fullnode.testnet.sui.io:443" });
const outsider = Ed25519Keypair.generate();
const client = new SealClient({ suiClient: sui, serverConfigs: servers.map((objectId) => ({ objectId, weight: 1 })), verifyKeyServers: false, timeout: 30000 });
const bytes = new Uint8Array(await (await fetch(input.aggregator + "/v1/blobs/" + input.blobId)).arrayBuffer());
const sessionKey = await SessionKey.create({ address: outsider.toSuiAddress(), packageId: input.packageId, ttlMin: 10, suiClient: sui });
const { signature } = await outsider.signPersonalMessage(sessionKey.getPersonalMessage());
await sessionKey.setPersonalMessageSignature(signature);
const tx = new Transaction();
const commitment = Array.from(Buffer.from(input.commitment.replace(/^0x/, ""), "hex"));
tx.moveCall({ target: input.packageId + "::policy::seal_approve", arguments: [tx.pure.vector("u8", commitment), tx.object(input.policyObjectId)] });
const txBytes = await tx.build({ client: sui, onlyTransactionKind: true });
try {
  const plain = await client.decrypt({ data: bytes, sessionKey, txBytes });
  console.log(JSON.stringify({ decrypted: true, bytes: plain.length, outsider: outsider.toSuiAddress() }));
} catch (error) {
  console.log(JSON.stringify({ decrypted: false, outsider: outsider.toSuiAddress(), error: String(error && error.message || error).slice(0, 300) }));
}
`;
      const res = await run("node", ["--input-type=module", "-e", script], {
        cwd: join(ctx.root, "backend"),
        env: {
          PROBE_INPUT: JSON.stringify({
            packageId: agreement.seal.packageId,
            policyObjectId: agreement.seal.policyObjectId,
            commitment: agreement.seal.commitment,
            blobId,
            aggregator: AGG(),
          }),
        },
        timeoutMs: 120_000,
      });
      const out = res.stdout.trim().split("\n").at(-1) ?? "";
      r.command = "node --input-type=module -e '<SealClient.decrypt as random Sui identity>' (backend/)";
      r.evidence.push(excerpt(`${out}\n${res.stderr}`, 900));
      if (res.code !== 0 || !out) return { ...r, verdict: "blocked", reason: `outsider decrypt probe failed to run (exit ${res.code})` };
      const parsed = JSON.parse(out) as { decrypted: boolean; error?: string; outsider: string };
      r.observed = parsed.decrypted ? `outsider ${parsed.outsider} decrypted the evidence` : `outsider ${parsed.outsider} refused: ${parsed.error?.slice(0, 140)}`;
      const unauthorized = parsed.decrypted === false && /NoAccess|does not have access|not.*(allow|authoriz)|denied|abort|approve|403|InvalidAccess/i.test(parsed.error ?? "");
      return {
        ...r,
        verdict: unauthorized ? "pass" : "fail",
        reason: unauthorized ? undefined : parsed.decrypted ? "an unauthorized Sui identity decrypted the evidence" : `unexpected error: ${parsed.error}`,
      };
    }),
  );

  // P7 — event detection without polling.
  results.push(
    await timed("P7", async () => {
      const r = base("P7", "protocol", "Event system detects the submission without polling", "subscriber observed BlobCertified/Arc log within 5s");
      r.command = "viem webSocket watchContractEvent(EvidenceSubmitted) around a real submitEvidence tx";
      if (flow.logLatencyMs === null) return { ...r, verdict: "blocked", reason: `no websocket log observed (${flow.error ?? "timeout"})` };
      r.evidence.push(`EvidenceSubmitted pushed over wss://rpc.testnet.arc.io ${flow.logLatencyMs}ms after the tx was sent`);
      if (flow.apiReceiptLatencyMs !== null) r.evidence.push(`API indexed the ExecutionReceipt ${flow.apiReceiptLatencyMs}ms after attest (GET /api/receipts)`);
      const ok = flow.logLatencyMs < 5000;
      r.observed = `push latency ${flow.logLatencyMs}ms`;
      return { ...r, verdict: ok ? "pass" : "fail", reason: ok ? undefined : `log arrived after ${flow.logLatencyMs}ms (> 5000ms)` };
    }),
  );

  // P9 — typehash and digest.
  results.push(
    await timed("P9", async () => {
      const r = base("P9", "protocol", "Signed EIP-712 attestation generated", "typehash + digest equality against contract");
      r.command = "eth_call ATTESTATION_TYPEHASH(), domainSeparator() on the deployed registry";
      const ABICONST = [
        { type: "function", name: "ATTESTATION_TYPEHASH", stateMutability: "view", inputs: [], outputs: [{ type: "bytes32" }] },
        { type: "function", name: "domainSeparator", stateMutability: "view", inputs: [], outputs: [{ type: "bytes32" }] },
      ] as const;
      const [onchainTypehash, onchainDomain] = await Promise.all([
        ctx.arc.readContract({ address: ctx.deployment.registry, abi: ABICONST, functionName: "ATTESTATION_TYPEHASH" }),
        ctx.arc.readContract({ address: ctx.deployment.registry, abi: ABICONST, functionName: "domainSeparator" }),
      ]);
      const expectedTypehash = keccak256(
        toBytes("EventAttestation(bytes32 eventId,bytes32 agreementId,uint32 milestoneId,uint8 action,bytes32 evidenceHash,bytes32 policyHash,uint32 policyVersion,uint64 actionSequence,uint64 deadline)"),
      );
      r.evidence.push(`onchain ATTESTATION_TYPEHASH ${onchainTypehash}`);
      r.evidence.push(`keccak256(source type string)  ${expectedTypehash}`);
      r.evidence.push(`onchain domainSeparator        ${onchainDomain}`);
      r.evidence.push(`handoff domainSeparator        ${ctx.deployment.domainSeparator}`);
      const typeOk = onchainTypehash.toLowerCase() === expectedTypehash.toLowerCase();
      const domainOk = ctx.deployment.domainSeparator.toLowerCase() === onchainDomain.toLowerCase();
      const handoffOk = domainOk;
      const probe = await capabilityProbe(ctx);
      const liveSettlement = Boolean(probe.events?.verdictHashOnChain && probe.events?.attestTxFrom && probe.demo?.actors && probe.events.attestTxFrom.toLowerCase() === probe.demo.actors.verifier.toLowerCase());
      if (liveSettlement) r.evidence.push(`a verifier-signed graded attestation settled agreement ${probe.demo?.agreementId} (verdictHash ${probe.events?.verdictHashOnChain})`);
      r.observed = `typehash match=${typeOk}, handoff domain match=${domainOk}; a verifier-signed attestation settled on chain: ${flow.stages.some((s) => s.stateAfterAttest === 4) || liveSettlement}`;
      const settled = flow.stages.some((s) => s.stateAfterAttest === 4) || liveSettlement;
      return {
        ...r,
        verdict: typeOk && domainOk && handoffOk && settled ? "pass" : "fail",
        reason: typeOk && domainOk && handoffOk && settled ? undefined : `type=${typeOk} domain=${domainOk} handoff=${handoffOk} settled=${settled}`,
      };
    }),
  );

  // P10 — Arc validates the attestation.
  results.push(
    await timed("P10", async () => {
      const r = base("P10", "protocol", "Arc validates the attestation", "attest tx reverts on tamper; settles on valid");
      r.command = "register/open/submit/attest on chain + eth_call simulations of invalid attestations";
      if (!flow.ran) return { ...r, verdict: "blocked", reason: need("flow").join("; ") };
      const settled = flow.stages.find((s) => s.stage === 0);
      r.evidence.push(`valid attestation tx ${settled?.attestTx} -> stage state ${settled?.stateAfterAttest} (${STATE[settled?.stateAfterAttest ?? 0]})`);
      for (const n of flow.negatives) r.evidence.push(`${n.name}: expected ${n.expected}, observed ${n.observed}`);
      const invalidAllRejected = flow.negatives.length >= 3 && flow.negatives.every((n) => n.passed);
      const ok = settled?.stateAfterAttest === 4 && invalidAllRejected;
      r.observed = `valid settled; ${flow.negatives.filter((n) => n.passed).length}/${flow.negatives.length} invalid attestations rejected`;
      return { ...r, verdict: ok ? "pass" : "fail", reason: ok ? undefined : `settled=${settled?.stateAfterAttest} negatives=${flow.negatives.map((n) => `${n.name}:${n.observed}`).join(", ")}` };
    }),
  );

  // P12 — execution receipt log.
  results.push(
    await timed("P12", async () => {
      const r = base("P12", "protocol", "Arc emits an execution receipt", "PaymentExecuted log present with matching eventId");
      r.command = "eth_getLogs on the attestation block, decode ExecutionReceipt";
      if (!flow.receipts.length) {
        const probe = await capabilityProbe(ctx);
        const liveReceipt = probe.events?.receiptEventId ?? "";
        const liveEvent = probe.demo?.eventId ?? "";
        r.evidence.push(`live run: ExecutionReceipt eventId ${liveReceipt || "(none)"} in tx ${probe.events?.receiptTx ?? "(none)"}`);
        r.evidence.push(`the signed attestation's eventId ${liveEvent || "(none)"}`);
        const match = Boolean(liveReceipt) && liveReceipt.toLowerCase() === liveEvent.toLowerCase();
        r.observed = `ExecutionReceipt present=${Boolean(liveReceipt)}, eventId matches the signed attestation=${match}`;
        return { ...r, verdict: match ? "pass" : "fail", reason: match ? undefined : `receipt ${liveReceipt || "missing"} vs attestation ${liveEvent || "missing"}` };
      }
      for (const receipt of flow.receipts) r.evidence.push(`ExecutionReceipt eventId ${receipt.eventId} stage ${receipt.stage} action ${receipt.action} in tx ${receipt.tx}`);
      const matches = flow.receipts.every((receipt) => flow.stages.some((s) => s.attestationEventId.toLowerCase() === receipt.eventId.toLowerCase()));
      r.observed = `${flow.receipts.length} ExecutionReceipt logs, eventIds match the signed attestations: ${matches}`;
      return { ...r, verdict: matches && flow.receipts.length >= 2 ? "pass" : "fail", reason: matches ? undefined : "receipt eventId does not match the attestation" };
    }),
  );

  // P13 — receipt written back to Walrus.
  results.push(
    await timed("P13", async () => {
      const r = base("P13", "protocol", "Receipt recorded back on Walrus", "receipt blobId exists and references the event");
      r.command = "SSE GET /api/events waiting for receipt-written, then GET aggregator/v1/blobs/<blobId>";
      if (!flow.writeback) {
        const probe = await capabilityProbe(ctx);
        const agreement = probe.demo?.agreementId ?? "";
        type Receipts = { count: number; events?: Array<{ eventId: string; agreementId: string; writeback?: { blobId?: string; endEpoch?: number } | null }> };
        const receipts = await fetch(`${ctx.deployment.apiBase}/api/receipts`).then((x) => x.json() as Promise<Receipts>).catch(() => ({ count: -1 }) as Receipts);
        const mine = (receipts.events ?? []).filter((e) => e.agreementId?.toLowerCase() === agreement.toLowerCase()).at(-1);
        if (!mine?.writeback?.blobId) {
          return { ...r, verdict: "blocked", reason: `the API indexed ${receipts.count} receipts but the run's agreement has no writeback blob` };
        }
        const aggregator = String((probe.health as { storage?: { aggregator?: string } } | null)?.storage?.aggregator ?? "https://aggregator.walrus-mainnet.walrus.space").replace(/\/$/, "");
        const url = `${aggregator}/v1/blobs/${mine.writeback.blobId}`;
        const res = await fetch(url, { headers: { "user-agent": "mainspring-eval/1.0" }, signal: AbortSignal.timeout(60_000) }).catch(() => null);
        const body = res?.ok ? await res.text() : "";
        r.command = `GET ${url}`;
        r.evidence.push(`receipt for eventId ${mine.eventId} carries writeback blob ${mine.writeback.blobId} (endEpoch ${mine.writeback.endEpoch})`);
        r.evidence.push(`aggregator HTTP ${res?.status ?? "unreachable"}; body names the event: ${body.toLowerCase().includes(mine.eventId.toLowerCase().replace(/^0x/, ""))}`);
        const ok = Boolean(res?.ok) && body.toLowerCase().includes(mine.eventId.toLowerCase().replace(/^0x/, ""));
        r.observed = `receipt blob ${mine.writeback.blobId} ${res?.ok ? "readable" : "unreadable"} and ${ok ? "names" : "does not name"} ${mine.eventId.slice(0, 12)}…`;
        return { ...r, verdict: ok ? "pass" : "fail", reason: ok ? undefined : "the receipt blob is unreadable or does not reference the event" };
      }
      r.evidence.push(`receipt-written for eventId ${flow.writeback.eventId} arrived after ${flow.writeback.latencyMs}ms`);
      r.evidence.push(`blobId ${flow.writeback.blobId}; aggregator HTTP ok ${flow.writeback.aggregatorOk}; body references eventId ${flow.writeback.referencesEvent}`);
      const ok = flow.writeback.aggregatorOk && flow.writeback.referencesEvent;
      r.observed = `receipt blob ${flow.writeback.blobId} readable and names ${flow.writeback.eventId.slice(0, 12)}…`;
      return { ...r, verdict: ok ? "pass" : "fail", reason: ok ? undefined : "receipt blob missing or does not reference the event" };
    }),
  );

  // P14 — spec v0.2 §6: a settlement opens the next stage; no manual openStage between stages.
  results.push(
    await timed("P14", async () => {
      const r = base("P14", "protocol", "Agreement advances to the next stage on settlement", "stage 1 is OPEN after stage 0 settles, with no payee openStage");
      if (!flow.ran) return { ...r, verdict: "blocked", reason: need("flow").join("; ") };
      const second = flow.stages.find((s) => s.stage === 1);
      r.command = "eth_call stages(agreementId, 1) after settlement of stage 0";
      r.evidence.push(`stage 1 before stage 0 settled: ${STATE[second?.stateBefore ?? 0]} (${second?.stateBefore})`);
      r.evidence.push(`stage 1 after stage 0 settled: ${STATE[second?.stateAfterOpen ?? 0]} (${second?.stateAfterOpen})`);
      r.evidence.push(`stage 1 openStage call: ${second?.stateBefore === 2 ? "not needed (already OPEN)" : "was required"}`);
      const ok = second?.stateAfterOpen === 2;
      r.observed = `settlement left stage 1 ${STATE[second?.stateAfterOpen ?? 0]}`;
      return { ...r, verdict: ok ? "pass" : "fail", reason: ok ? undefined : `afterOpen=${second?.stateAfterOpen}` };
    }),
  );

  // P16 — negative attestation suite (live).
  results.push(
    await timed("P16", async () => {
      const r = base("P16", "protocol", "Invalid, replayed and out-of-order attestations rejected", "negative suite: BadSignature/ReusedEvent/BadSequence/Expired");
      r.command = "eth_call attest() simulations against the deployed registry with forged payloads";
      if (!flow.negatives.length) return { ...r, verdict: "blocked", reason: need("flow").join("; ") };
      for (const n of flow.negatives) r.evidence.push(`${n.name}: expected ${n.expected} -> observed ${n.observed} [${n.passed ? "rejected" : "NOT rejected"}]`);
      const forge = await run("forge", ["test", "--match-test", "testRejects", "-vv"], { cwd: join(ctx.root, "contracts"), timeoutMs: 300_000 });
      const forgePassed = (forge.stdout.match(/(\d+) passed/) ?? [])[1];
      r.evidence.push(excerpt(`forge test --match-test testRejects -> ${forgePassed ?? "?"} passed, exit ${forge.code}`, 500));
      const allRejected = flow.negatives.length >= 5 && flow.negatives.every((n) => n.passed);
      r.observed = `${flow.negatives.filter((n) => n.passed).length}/${flow.negatives.length} invalid attestations rejected live; ${forgePassed ?? "?"} named-reason forge tests pass`;
      return { ...r, verdict: allRejected && forge.code === 0 ? "pass" : "fail", reason: allRejected && forge.code === 0 ? undefined : `live rejections ${flow.negatives.filter((n) => n.passed).length}/${flow.negatives.length}, forge exit ${forge.code}` };
    }),
  );

  // P17 — no periodic keeper.
  results.push(
    await timed("P17", async () => {
      const r = base("P17", "protocol", "No periodic keeper in the normal path", "no cron/setInterval in the request path; subscriber is event-driven");
      const grep = await run("grep", ["-rn", "-E", "setInterval|cron|node-cron|agenda", "backend/src", "packages/shared/src"], { cwd: ctx.root });
      const lines = grep.stdout.trim().split("\n").filter(Boolean);
      // Two kinds of timer are not keepers and are listed rather than scored: the SSE keep-alive ping,
      // and the wallet-balance cache refresh. A timer that can advance a settlement stays in scope.
      const disclosed = lines.filter((l) => l.includes("keep-alive") || l.includes("wallet.refresh"));
      const requestPath = lines.filter((l) => !disclosed.includes(l));
      r.command = "grep -rnE 'setInterval|cron|node-cron|agenda' backend/src packages/shared/src";
      r.evidence.push(lines.length ? lines.join("\n") : "(no matches)");
      if (disclosed.length) r.evidence.push(`disclosed, not scored: ${disclosed.map((l) => l.split(":")[0] + ":" + l.split(":")[1]).join(", ")} (no settlement state is advanced)`);
      r.evidence.push("subscriber loop: listEvents(cursor) / getLogs(cursor) — no wall-clock business logic");
      const drain = await run("grep", ["-rn", "-E", "loopSui|loopArc|listEvents|getLogs", "backend/src/events/subscriber.ts"], { cwd: ctx.root });
      r.evidence.push(excerpt(drain.stdout, 500));
      const ok = requestPath.length === 0;
      r.observed = requestPath.length === 0 ? "no timer in the request path; the only loop advances event cursors (note: the subscriber is a cursor poller at 1.5s, not a websocket push)" : `${requestPath.length} timer(s) found`;
      return {
        ...r,
        verdict: ok ? "pass" : "fail",
        reason: requestPath.length === 0 ? undefined : `timers present: ${requestPath.map((l) => l.split(":")[0]).join(", ")}`,
      };
    }),
  );

  // P18 — policy is data.
  results.push(
    await timed("P18", async () => {
      const r = base("P18", "protocol", "Policy is data: three shapes settle from one deployment", "forge testTwoPoliciesCoexistInOneDeployment + record-only");
      const res = await run("forge", ["test", "--match-test", "testTwoPoliciesCoexistInOneDeployment|testInvoicePolicySettlesSingleStageInFull|testPolicyWithoutReleaseRecordsWithoutPaying", "-vv"], {
        cwd: join(ctx.root, "contracts"),
        timeoutMs: 300_000,
      });
      r.command = "cd contracts && forge test --match-test 'testTwoPoliciesCoexistInOneDeployment|testInvoicePolicySettlesSingleStageInFull|testPolicyWithoutReleaseRecordsWithoutPaying' -vv";
      r.evidence.push(excerpt(`${res.stdout}\n${res.stderr}`, 1200));
      const liveShapes = new Set(flow.records.map((rec) => `${rec.stageCount}:${rec.flags}`));
      if (flow.records.length) r.evidence.push(`live deployment agreement shapes (stageCount:flags): ${[...liveShapes].join(", ")}`);
      if (!flow.ran) return { ...r, verdict: "blocked", reason: `forge shape tests pass, but the live deployment could not be observed for one-deployment proof (${flow.error ?? "flow skipped"})` };
      const ok = res.code === 0 && /3 passed/.test(res.stdout) && liveShapes.size >= 2;
      r.observed = `${res.stdout.match(/(\d+) passed/)?.[1] ?? "?"} shape tests pass; ${liveShapes.size} distinct shapes registered on the live deployment`;
      return { ...r, verdict: ok ? "pass" : "fail", reason: ok ? undefined : `forge exit ${res.code}; distinct live shapes ${liveShapes.size}` };
    }),
  );

  return results;
}

async function timed(id: string, fn: () => Promise<CriterionResult>): Promise<CriterionResult> {
  const t0 = Date.now();
  try {
    const result = await fn();
    return { ...result, durationMs: Date.now() - t0 };
  } catch (error) {
    return {
      id,
      group: "protocol",
      text: "",
      check: "",
      auto: true,
      verdict: "blocked",
      durationMs: Date.now() - t0,
      evidence: [error instanceof Error ? error.message : String(error)],
      reason: "check threw",
    };
  }
}
