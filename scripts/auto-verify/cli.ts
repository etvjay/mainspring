/**
 * Entry point the workflow calls: build the manifest from this run's test output, then run the
 * unattended loop. Keys come from the environment (repository secrets); nothing is ever printed
 * except public addresses, hashes and transaction ids.
 *
 *   node --experimental-transform-types scripts/auto-verify/cli.ts --config <file> [--dry-run]
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { EvidenceManifest } from "@mainspring/shared";
import { ACTION } from "@mainspring/shared";
import type { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";

import { privateKeyToAccount } from "viem/accounts";
import { ArcClient } from "../../backend/src/chain/arc.ts";
import { config as runtime } from "../../backend/src/config.ts";
import { evidenceHashOf, manifestBytes } from "../../backend/src/evidence/manifest.ts";
import {
  assertUnixSeconds,
  evidenceExpirySeconds,
  retentionFloorSeconds,
} from "../../backend/src/evidence/retention.ts";
import { SealRegistry } from "../../backend/src/seal/principal.ts";
import { evaluateCiphertext } from "../../backend/src/verifier/engine.ts";
import { WalrusStore } from "../../backend/src/walrus/uploader.ts";
import { type AutoVerifyConfig, Refusal, loadConfig } from "./config.ts";
import { requireSecrets, suiKeypairFromSecret } from "./keys.ts";
import { buildCiManifest, collectFiles, parseForgeReport, parseVitestReport, sumTotals } from "./manifest.ts";
import { type ChainPort, type PipelineDeps, type RunSummary, runAutoVerify } from "./pipeline.ts";
import { type EvidenceWriter, PublisherWriter, SdkWriter, waitForBlob } from "./walrus.ts";

type Hex = `0x${string}`;

interface Args {
  config: string;
  dryRun: boolean;
  resumeBlob?: string;
  forgeReports: string[];
  vitestReports: string[];
  out?: string;
  repoRoot: string;
}

function parseArgs(argv: string[]): Args {
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const args: Args = {
    config: process.env.AUTO_VERIFY_CONFIG ?? join(repoRoot, "scripts/auto-verify/agreements/arc-testnet.json"),
    dryRun: false,
    forgeReports: [],
    vitestReports: [],
    repoRoot,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = (): string => {
      const value = argv[++i];
      if (!value) throw new Error(`${arg} needs a value`);
      return value;
    };
    if (arg === "--config") args.config = next();
    else if (arg === "--dry-run") args.dryRun = true;
    else if (arg === "--resume-blob") args.resumeBlob = next();
    else if (arg === "--forge-report") args.forgeReports.push(next());
    else if (arg === "--vitest-report") args.vitestReports.push(next());
    else if (arg === "--out") args.out = next();
    else if (arg === "--repo-root") args.repoRoot = next();
    else throw new Error(`unknown argument ${arg}`);
  }
  return args;
}

function git(repoRoot: string, args: string[]): string {
  try {
    return execFileSync("git", ["-C", repoRoot, ...args], { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

export function buildManifestForRun(args: Args, config: AutoVerifyConfig): EvidenceManifest {
  const files = collectFiles(args.repoRoot, config.evidence.paths);
  const totals = sumTotals(
    ...args.vitestReports.map((path) => parseVitestReport(path)),
    ...args.forgeReports.map((path) => parseForgeReport(path)),
  );
  const commit = git(args.repoRoot, ["rev-parse", "HEAD"]) || process.env.GITHUB_SHA || "unknown";
  const submittedAt =
    git(args.repoRoot, ["show", "-s", "--format=%cI", "HEAD"]) ||
    new Date(Number(process.env.SOURCE_DATE_EPOCH ?? 0) * 1000 || Date.now()).toISOString();
  return buildCiManifest({
    agreementId: config.agreement.id,
    milestoneId: config.agreement.stage,
    submittedBy: config.agreement.contractor,
    commit,
    submittedAt,
    files,
    tests: totals,
  });
}

function writerFor(suiKeypairValue: Ed25519Keypair): EvidenceWriter {
  const mode = (process.env.MAINSPRING_WALRUS_UPLOAD ?? "publisher").toLowerCase();
  if (mode === "sdk") return new SdkWriter(new WalrusStore(suiKeypairValue));
  if (mode !== "publisher") throw new Error(`MAINSPRING_WALRUS_UPLOAD must be "publisher" or "sdk", got "${mode}"`);
  return new PublisherWriter(process.env.WALRUS_PUBLISHER ?? "https://publisher.walrus-testnet.walrus.space");
}

export function chainPort(arc: ArcClient, contractorKey: Hex, verifierKey: Hex): ChainPort {
  return {
    agreement: async (id) => {
      const agreement = await arc.agreementOf(id);
      return { verifier: agreement.verifier, active: agreement.active };
    },
    policy: (id) => arc.policyOf(id),
    stage: async (id, stage) => {
      const value = await arc.stageState(id, stage);
      return { state: value.state, evidenceHash: value.evidenceHash as Hex };
    },
    nextSequence: (id) => arc.nextSequence(id),
    submitEvidence: (args) =>
      arc.submitEvidence(
        contractorKey,
        args.agreementId,
        args.stage,
        args.evidenceHash,
        BigInt(args.evidenceExpiresAt),
      ),
    attest: (payload, signature) =>
      arc.send(verifierKey, {
        address: arc.address,
        abi: [
          {
            type: "function",
            name: "attest",
            stateMutability: "nonpayable",
            inputs: [
              {
                name: "att",
                type: "tuple",
                components: [
                  { name: "eventId", type: "bytes32" },
                  { name: "agreementId", type: "bytes32" },
                  { name: "milestoneId", type: "uint32" },
                  { name: "action", type: "uint8" },
                  { name: "evidenceHash", type: "bytes32" },
                  { name: "actionSequence", type: "uint64" },
                  { name: "deadline", type: "uint64" },
                ],
              },
              { name: "signature", type: "bytes" },
            ],
            outputs: [],
          },
        ] as never,
        functionName: "attest",
        args: [
          {
            eventId: payload.eventId,
            agreementId: payload.agreementId,
            milestoneId: payload.milestoneId,
            action: payload.action,
            evidenceHash: payload.evidenceHash,
            actionSequence: payload.actionSequence,
            deadline: payload.deadline,
          },
          signature,
        ],
      }),
  };
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  try {
    const config = loadConfig(args.config);
    const keys = requireSecrets();
    const verifier = privateKeyToAccount(keys.verifier.key);
    const contractor = privateKeyToAccount(keys.contractor.key);
    if (verifier.address.toLowerCase() !== config.agreement.verifier.toLowerCase()) {
      throw new Refusal(
        "signer_not_verifier",
        `MAINSPRING_VERIFIER_KEY is ${verifier.address}, the agreement verifier is ${config.agreement.verifier}`,
      );
    }
    if (contractor.address.toLowerCase() !== config.agreement.contractor.toLowerCase()) {
      throw new Refusal(
        "registrar_not_contractor",
        `MAINSPRING_CONTRACTOR_KEY is ${contractor.address}, the agreement contractor is ${config.agreement.contractor}`,
      );
    }

    const manifest = buildManifestForRun(args, config);
    const evidenceHash = evidenceHashOf(manifest);
    console.log(
      JSON.stringify(
        {
          event: "manifest",
          agreementId: config.agreement.id,
          stage: config.agreement.stage,
          deliverables: manifest.deliverables.length,
          metrics: manifest.metrics,
          evidenceHash,
          dryRun: args.dryRun,
        },
        null,
        2,
      ),
    );

    const arc = new ArcClient(config.network.registry);
    const seal = new SealRegistry();
    const sui = suiKeypairFromSecret(keys.sui);
    const walrus = new WalrusStore(sui);
    const writer = writerFor(sui);
    let registeredEpoch = 0;
    let endEpoch = 0;

    const deps: PipelineDeps = {
      chain: chainPort(arc, keys.contractor.key, keys.verifier.key),
      async publish(value) {
        const bytes = manifestBytes(value);
        const ciphertext = await seal.encrypt({
          packageId: config.seal.packageId,
          identity: config.seal.commitment,
          data: bytes,
        });
        const write = await writer.put(ciphertext, config.retention.termEpochs);
        registeredEpoch = write.registeredEpoch;
        endEpoch = write.endEpoch;
        const seconds = assertUnixSeconds(
          evidenceExpirySeconds({
            nowMs: Date.now(),
            registeredEpoch: write.registeredEpoch,
            endEpoch: write.endEpoch,
            epochSeconds: runtime.limits.epochSeconds,
          }),
          "evidenceExpiresAt",
        );
        if (seconds < retentionFloorSeconds(config.retention.agreementEnd)) {
          throw new Refusal(
            "retention_too_short",
            `the blob lapses ${new Date(seconds * 1000).toISOString()}, before agreement end + dispute tail`,
          );
        }
        await waitForBlob(runtime.walrus.aggregator, write.blobId);
        return {
          blobId: write.blobId,
          evidenceHash,
          evidenceExpiresAt: seconds,
          bytes: bytes.length,
          ciphertextBytes: ciphertext.length,
          write,
        };
      },
      async evaluate({ blobId, onChainEvidenceHash }) {
        return evaluateCiphertext(
          {
            agreementId: config.agreement.id,
            milestoneId: config.agreement.stage,
            rule: config.policy.rule,
            seal: {
              packageId: config.seal.packageId,
              policyObjectId: config.seal.policyObjectId,
              commitment: config.seal.commitment,
            },
            blobId,
            onChainEvidenceHash,
          },
          {
            arc,
            seal,
            walrus,
            suiAddress: sui.toSuiAddress(),
            suiKeypair: sui,
          },
        );
      },
      signer: { address: verifier.address as Hex, signTypedData: (typed) => verifier.signTypedData(typed) },
      registrar: { address: contractor.address as Hex },
      now: () => Date.now(),
      log: (event) => console.error(JSON.stringify(event)),
    };

    const summary = await runAutoVerify({ config, manifest, dryRun: args.dryRun, resumeBlobId: args.resumeBlob }, deps);
    const upload = registeredEpoch > 0 ? { uploader: writer.kind, registeredEpoch, endEpoch } : {};
    const body = { ...summary, evidenceHash, ...upload };
    console.log(JSON.stringify(body, null, 2));
    if (args.out) writeFileSync(args.out, JSON.stringify(body, null, 2));
    if (summary.outcome === "attested" && summary.action === ACTION.REJECT) {
      console.error("attested a REJECT verdict: the evidence did not satisfy the policy rule");
    }
    return 0;
  } catch (error) {
    return report(error);
  }
}

function report(error: unknown): number {
  if (error instanceof Refusal) {
    console.error(JSON.stringify({ refused: error.code, message: error.message }, null, 2));
    return error.exitCode;
  }
  const message = error instanceof Error ? error.message : String(error);
  console.error(JSON.stringify({ error: "run_failed", message }, null, 2));
  return 1;
}

process.exitCode = await main();
