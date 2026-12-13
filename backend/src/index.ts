import { existsSync, readFileSync, statSync } from "node:fs";
import {
  AGREEMENT_TERMS_TYPES,
  ATTESTATION_TYPES,
  type AgreementRecord,
  type AgreementTerms,
  type EventEnvelope,
  type EvidenceManifest,
  GRADED_REGISTRY_ADDRESS,
  type MilestoneRecord,
  NETWORKS,
  REGISTRY_ADDRESS,
  type Rubric,
  type Rule,
  STAGE_STATE_LABEL,
  eip712Domain,
  parseNetwork,
  registrationCalls,
  renderRubric,
  rubricHash,
  validateRubric,
  verifyEnvelope,
} from "@mainspring/shared";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { hashTypedData, isAddress, isHex, keccak256, parseUnits, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { createApi } from "./api/server.ts";
import { ArcClient } from "./chain/arc.ts";
import { config, fromRoot } from "./config.ts";
import { createRunLedger } from "./demo/ledger.ts";
import { DEMO_CHAIN_ID, type DemoRunInput, type DemoRunResult, type DemoRunner, createDemoRunner } from "./demo/run.ts";
import { deriveAttestationEventId, deriveHistory, headOf } from "./events/envelope-history.ts";
import { syncAgreementEnvelopes } from "./events/envelope-sync.ts";
import { Subscriber } from "./events/subscriber.ts";
import { buildManifest, evidenceHashOf, manifestBytes } from "./evidence/manifest.ts";
import { assertUnixSeconds, evidenceExpirySeconds, retentionFloorSeconds } from "./evidence/retention.ts";
import { MAX_ESCROW_PER_AGREEMENT, MAX_WITHDRAW_PER_CALL, assertEscrowAllowed } from "./guards.ts";
import {
  adjudicate,
  appealModel,
  describeJuror,
  baseTypedData as frozenTypedData,
  gradedAttestation,
  gradedTypedData,
  requireJuror,
} from "./juror/index.ts";
import { MorseStore, morseConfigured } from "./morse/store.ts";
import { type CompileResult, compileAgreement, refusedCompile } from "./policy/compile.ts";
import { describeCompiler, selectCompiler } from "./policy/compilers.ts";
import { installProcessGuards } from "./process-guards.ts";
import { createSealPolicy } from "./seal/policy.ts";
import { SealRegistry } from "./seal/principal.ts";
import { SecretFileError, assertRegularSecretFile } from "./startup/secret-files.ts";
import { Store } from "./store/index.ts";
import { WAL_COIN_TYPE, WAL_COIN_TYPES, draftGasBudget } from "./sui/gas.ts";
import { WalletStatus } from "./sui/wallet.ts";
import { evaluateEvidence, readEvidence } from "./verifier/engine.ts";
import { WalrusStore } from "./walrus/uploader.ts";

/**
 * The protocol service. It holds no Arc key and signs nothing: policy is drafted here, evidence is
 * sealed and written here, the verification engine evaluates here, and everything the chain says is
 * indexed here. The console signs every transaction with the acting party's own key.
 */
// First, before anything can start a background write: a rejected promise must not take the index down.
installProcessGuards();

const store = new Store();

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

/** A path that is a regular file (or a symlink to one); a directory here is the EISDIR trap, not data. */
function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Party addresses for labelling only; no key material is used by this process. */
function loadActors(): { payer: string; payee: string; verifier: string } {
  const fromEnv = {
    payer: process.env.PAYER_ADDRESS ?? "",
    payee: process.env.PAYEE_ADDRESS ?? "",
    verifier: process.env.VERIFIER_ADDRESS ?? "",
  };
  if (fromEnv.payer && fromEnv.payee && fromEnv.verifier) return fromEnv;
  const file = `${config.dataDir}/keys.json`;
  if (!existsSync(file)) return fromEnv;
  const keys = JSON.parse(readFileSync(file, "utf8")) as Record<string, string>;
  // Addresses only: the process derives them from the demo key file and never keeps the keys.
  const addressOf = (key: string | undefined) => {
    if (!key) return "";
    try {
      return privateKeyToAccount(key as `0x${string}`).address;
    } catch {
      return "";
    }
  };
  return {
    payer: fromEnv.payer || addressOf(keys.client),
    payee: fromEnv.payee || addressOf(keys.contractor),
    verifier: fromEnv.verifier || addressOf(keys.verifier),
  };
}

function loadRegistry(): `0x${string}` {
  const explicit = process.env.REGISTRY_ADDRESS?.trim();
  if (explicit) return explicit as `0x${string}`;
  const file = `${config.dataDir}/deployment.json`;
  if (existsSync(file)) {
    const deployment = JSON.parse(readFileSync(file, "utf8")) as { registry: `0x${string}` };
    return deployment.registry;
  }
  // Each network carries its own compiled deployment, so a mainnet boot never falls back to a testnet
  // contract. The live boot check below still reads the bytecode and refuses a codeless address.
  return NETWORKS[config.arc.network].registry.address;
}

/**
 * The Sui principal that writes to Walrus and holds the verifier's Seal decryption capability.
 *
 * The path is checked as a regular file first: a missing bind-mount source becomes an empty directory
 * inside the container, and reading it fails with EISDIR, which names neither the file nor the cause.
 */
function loadSuiKeypair(): Ed25519Keypair {
  const recorded = isFile(`${config.dataDir}/keys.json`)
    ? (JSON.parse(readFileSync(`${config.dataDir}/keys.json`, "utf8")) as { suiKeyFile?: string }).suiKeyFile
    : undefined;
  const candidate = process.env.SUI_KEY_FILE
    ? { path: fromRoot(process.env.SUI_KEY_FILE), envVar: "SUI_KEY_FILE" }
    : {
        path: fromRoot(recorded ?? `${config.dataDir}/sui.key`),
        envVar: recorded ? "keys.json:suiKeyFile" : "DATA_DIR/sui.key",
      };
  assertRegularSecretFile(candidate.path, {
    envVar: candidate.envVar,
    purpose: "Sui key that writes evidence to Walrus and decrypts it for evaluation",
  });
  return Ed25519Keypair.fromSecretKey(readFileSync(candidate.path, "utf8").trim());
}

/**
 * A secret file that is not a file is fatal and must read as one plain line with a non-zero exit, not as a
 * guarded uncaughtException: the process guard keeps long-lived work alive, and a boot failure is not that.
 */
function loadSuiKeypairOrDie(): Ed25519Keypair {
  try {
    return loadSuiKeypair();
  } catch (error) {
    if (error instanceof SecretFileError) fail(error.message);
    fail(`cannot load the Sui key: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * The key that signs storage writes. It is the same file as the Seal/writer key unless
 * `STORAGE_KEY_FILE` names another, so a deployment can fund a mainnet writer without moving the Seal
 * identity — but a half-configured path is fatal, exactly like the primary one.
 */
function loadStorageKeypair(keypair: Ed25519Keypair): Ed25519Keypair {
  if (!config.storage.keyFile) return keypair;
  const path = fromRoot(config.storage.keyFile);
  assertRegularSecretFile(path, {
    envVar: "STORAGE_KEY_FILE",
    purpose: "Sui key that signs Walrus storage writes",
  });
  return Ed25519Keypair.fromSecretKey(readFileSync(path, "utf8").trim());
}

const registry = loadRegistry();
const arc = new ArcClient(registry);

/**
 * The demo runner spends server-held testnet keys, so it is built lazily and only when all three are
 * present. It targets the graded registry: the live v1.1 address has no `attestGraded`, and a runner
 * pointed at it would settle nothing after taking the escrow.
 */
// Composed deployments forward this as an empty string when it is unset, so an empty value has to mean
// "the compiled default". The demo always targets the testnet graded deployment.
const demoRegistry = (process.env.DEMO_REGISTRY_ADDRESS || GRADED_REGISTRY_ADDRESS) as `0x${string}`;
const demoArc = new ArcClient(demoRegistry);
let demoRunner: DemoRunner | null | undefined;
/** Recent runs, kept in memory only: the chain is the durable record, this is what the page reads back. */
const runLedger = createRunLedger<DemoRunResult>();

/** A 32-byte hex string, compared by length and characters rather than a regex on request input. */
const isBytes32 = (value: string): boolean => value.length === 66 && isHex(value, { strict: true });

/** 32-byte hex only: a malformed key is refused before any library can quote it back in an error. */
const isPrivateKey = (value: string | undefined): value is `0x${string}` =>
  Boolean(value && /^0x[0-9a-fA-F]{64}$/.test(value));

function demoKeypair(): { payer: `0x${string}`; payee: `0x${string}`; verifier: `0x${string}` } | null {
  const payer = process.env.DEMO_PAYER_KEY;
  const payee = process.env.DEMO_PAYEE_KEY;
  const verifier = process.env.DEMO_VERIFIER_KEY;
  if (!isPrivateKey(payer) || !isPrivateKey(payee) || !isPrivateKey(verifier)) return null;
  return { payer, payee, verifier };
}

function demoRunnerFor(): DemoRunner | null {
  if (demoRunner !== undefined) return demoRunner;
  // The demo spends server-held testnet keys. A mainnet service has no demo, because that would be
  // someone else's money standing in for the visitor's own escrow.
  if (config.arc.network !== "testnet") {
    demoRunner = null;
    return demoRunner;
  }
  const keys = demoKeypair();
  if (!keys) {
    demoRunner = null;
    return demoRunner;
  }
  try {
    demoRunner = createDemoRunner(
      {
        chain: demoArc,
        adjudicate: (input) => adjudicate(input, { model: requireJuror() }),
        keys,
        explorer: config.arc.explorer,
        // Pack artifacts go through the same content-addressed path the evidence uses: a Morse entry
        // when Morse is configured, the storage client otherwise. Each attempt is bounded and a refusal
        // is reported with its reason. No blob id is invented, and nothing is called sealed unless it
        // was: a demo agreement has no Seal policy object, so these bytes go in as written.
        storeDocument: async ({ agreementId, artifact, bytes, contentType, sealed }) => {
          const write = morse
            ? morse.publishDocument({ agreementId, artifact, bytes, contentType, epochs: 2 }, { attempts: 1 })
            : storage.write(bytes, { epochs: 2, attempts: 1 });
          const written = await Promise.race([
            write,
            new Promise<never>((_, reject) =>
              setTimeout(
                () => reject(new Error(`the storage write did not complete within ${config.storage.stepTimeoutMs}ms`)),
                config.storage.stepTimeoutMs,
              ).unref(),
            ),
          ]);
          // The label names the path that ran: `walrus-mainnet` for a bare blob, `morse-<network>` when
          // Morse published it. A mainnet write takes tens of seconds, so the demo's budget is its own.
          return {
            blobId: written.blobId,
            via: written.storage,
            storage: written.storage,
            readUrl: written.readUrl,
            // Nothing is sealed on this path: sealing needs the agreement's Seal policy object, and a demo
            // agreement has none. The artifact carries `sealRequired` separately, so a reader is told the
            // evidence was passed inline instead of being shown a privacy property the bytes do not have.
            sealed: false,
            sealReason: sealed
              ? "this run has no Seal policy object, so the artifact is stored as plaintext and the evidence is passed to the juror inline"
              : null,
            storedBytes: bytes.length,
          };
        },
      },
      {
        runsPerIpPerHour: Number(process.env.DEMO_RUNS_PER_IP_HOUR ?? 4),
        maxConcurrent: Number(process.env.DEMO_MAX_CONCURRENT ?? 2),
        dailyRunCap: Number(process.env.DEMO_DAILY_CAP ?? 120),
      },
    );
  } catch {
    // Never echo the constructor's message: a key parser can quote the key it rejected.
    console.error("the demo runner could not be constructed from DEMO_*_KEY; the demo is off until it can");
    demoRunner = null;
  }
  return demoRunner;
}
// Seal stays on Sui testnet: its policy package is a testnet package and `seal_approve` runs there.
const seal = new SealRegistry();
const suiKeypair = loadSuiKeypairOrDie();
/**
 * The storage client: its own network, node, aggregator and key. Every byte this service stores goes
 * through it — pack artifacts, the sealed evidence ciphertext, execution receipts — so storage can move
 * to Walrus mainnet while Seal keeps its testnet identity.
 */
const storage = new WalrusStore(loadStorageKeypair(suiKeypair), {
  network: config.storage.network,
  suiRpc: config.storage.rpc,
  aggregator: config.storage.aggregator,
  relay: config.storage.relay,
  timeoutMs: config.storage.writeTimeoutMs,
});
// Morse is the default receipt writer: the audit trail is a Morse entry on Walrus, not a bare blob.
// Without a publication and publisher cap it stays off, and the raw Walrus path keeps working. It can
// only publish into a publication that exists on the network it was provisioned on, so a Morse config
// that disagrees with the storage network is off too — the service says so rather than writing receipts
// to a chain nobody asked for.
const morseWanted = morseConfigured();
const morse =
  morseWanted && config.morse.network === config.storage.network
    ? new MorseStore(suiKeypair, {
        // A Morse publication lives on the storage network, so the store gets that leg's node, relay and
        // aggregator — never the Seal client's testnet ones.
        network: config.storage.network,
        rpcUrl: config.storage.rpc,
        relay: config.storage.relay,
        aggregator: config.storage.aggregator,
        timeoutMs: config.storage.writeTimeoutMs,
      })
    : null;
if (morseWanted && !morse) {
  console.warn(
    `Morse is configured for ${config.morse.network} but storage writes to ${config.storage.network}; receipts use raw Walrus blobs`,
  );
}
if (config.morse.publicationId && !config.morse.publisherCapId) {
  console.warn("MORSE_PUBLICATION_ID is set but MORSE_PUBLISHER_CAP_ID is not; receipts stay on the raw Walrus path");
}
if (config.walrus.publisherFallback && config.storage.network !== "testnet") {
  console.warn("WALRUS_FALLBACK_PUBLISHER is a testnet service; it is ignored on mainnet storage");
}
const subscriber = new Subscriber({ arc, morse, walrus: storage, store });
const actors = loadActors();

/**
 * SUI and WAL for the writer. The faucet has no programmatic path any more, so a dry wallet is a human
 * task; reporting it in `/health` is what makes it visible before a judge's draft fails.
 */
const wallet = new WalletStatus({
  address: suiKeypair.toSuiAddress(),
  draftGasBudget,
  balance: async (coinType) => {
    const { balance } = await seal.suiClient.core.getBalance({ owner: suiKeypair.toSuiAddress(), coinType });
    return BigInt(balance.balance);
  },
});

/**
 * The storage writer's funding, read on the storage network. It is a second status on purpose: the
 * writer is funded on mainnet and nearly dry on testnet, and one number that mixed the two would report
 * the leg that matters as broke. WAL is a different coin type per network, so the read swaps it.
 */
const storageReads = new SuiGrpcClient({ network: config.storage.network, baseUrl: config.storage.rpc });
const storageWallet = new WalletStatus(
  {
    address: storage.address,
    draftGasBudget,
    balance: async (coinType) => {
      const type = coinType === WAL_COIN_TYPE ? WAL_COIN_TYPES[config.storage.network] : coinType;
      const { balance } = await storageReads.core.getBalance({ owner: storage.address, coinType: type });
      return BigInt(balance.balance);
    },
  },
  {
    suiPurpose: `a ${config.storage.network} Walrus write pays SUI gas to register and books its epochs in WAL`,
  },
);

/**
 * The evidence refs a milestone's committed manifest makes available to the juror.
 *
 * A ref whose value is a string is rendered server-side from the manifest, so the text is the bound
 * content, not the caller's. A ref whose value is `null` is an attachment the manifest names but does
 * not carry; its text must come from the caller and is labelled as supplied.
 */
function committedEvidenceRefs(manifest: EvidenceManifest): Map<string, string | null> {
  const refs = new Map<string, string | null>();
  refs.set("manifest", JSON.stringify(manifest, null, 2));
  for (const [key, value] of Object.entries(manifest.metrics ?? {})) refs.set(`metric:${key}`, String(value));
  (manifest.deliverables ?? []).forEach((text, index) => refs.set(`deliverable:${index}`, text));
  for (const name of manifest.attachments ?? []) refs.set(`attachment:${name}`, null);
  return refs;
}

const api = {
  registry,
  // Which compiler a compile request will use, so /health reports the active one rather than a guess.
  compiler: () => describeCompiler(),
  // Which juror /adjudicate will use. A deployment with no juror model reports configured:false here.
  juror: () => describeJuror(),
  wallet: () => wallet.get(),
  // Where bytes are written: the network, the aggregator a reader fetches them from, and the signer.
  // Reported so an operator reads the live storage leg instead of inferring it from an env file.
  // What this instance is pointed at, for the site's network switch. Each network's API reports its own
  // leg, so the switch never has to infer capability from a build constant.
  networks: () => ({
    selected: config.network,
    arc: {
      network: config.arc.network,
      chainId: config.arc.chainId,
      rpc: config.arc.rpc,
      explorer: config.arc.explorer,
      registry,
      configured: Boolean(registry),
    },
    seal: {
      network: config.sui.network,
      packageId: config.sui.packageId,
      available: config.sui.available,
      unavailableReason: config.sui.unavailableReason,
    },
    storage: { network: config.storage.network, aggregator: config.storage.aggregator },
  }),
  storage: async () => ({
    network: config.storage.network,
    label: storage.storage,
    rpc: config.storage.rpc,
    aggregator: config.storage.aggregator,
    relay: storage.relay || null,
    address: storage.address,
    writeTimeoutMs: config.storage.writeTimeoutMs,
    stepTimeoutMs: config.storage.stepTimeoutMs,
    // The Seal leg is a separate client on purpose: its policy package is a testnet package.
    seal: { network: config.sui.network, rpc: config.sui.rpc },
    wallet: await storageWallet.get(),
  }),
  // Where receipts are published, so an operator reads the live path instead of inferring it from env.
  morse: () => ({
    enabled: morse !== null,
    network: morse?.endpoints.network ?? config.morse.network,
    rpc: morse?.endpoints.rpcUrl ?? null,
    aggregator: morse?.endpoints.aggregator ?? null,
    publicationId: config.morse.publicationId,
    publisherCap: Boolean(config.morse.publisherCapId),
    collection: config.morse.collection,
    evidenceCollection: config.morse.evidenceCollection,
    fallbackRawWalrus: config.morse.fallbackRawWalrus,
  }),
  listAgreements: () => ({ agreements: store.listAgreements() }),
  getAgreement: (id: string) => store.getAgreement(id),
  // The writeback is part of a receipt's story: indexed on Arc, then written to Walrus. Exposing it lets a
  // reader see which half happened instead of inferring it from a stream it may have missed.
  receipts: () => ({
    count: store.receipts().length,
    chainHead: store.receipts().at(-1)?.eventId ?? null,
    written: store.receipts().filter((receipt) => store.hasWriteback(receipt.eventId)).length,
    events: store.receipts().map((receipt) => ({
      ...receipt,
      writeback: store.writeback(receipt.eventId),
    })),
  }),
  getReceipt: (eventId: string) => {
    const found = store.receipts().find((r) => r.eventId === eventId);
    if (!found) throw Object.assign(new Error("receipt not found"), { status: 404 });
    return { ...found, writeback: store.writeback(eventId) };
  },

  /**
   * The agreement's event history (spec v0.2 §5), in order, with each record's verification result so
   * a client can render a chain a third party can check rather than a log only this service believes.
   *
   * Cheap by construction: it reads the stored chain (one array), recomputes each id from its own
   * committed fields and checks the link — no RPC, no decryption. If nothing is stored yet and `sync`
   * is set, it derives once from the agreement's chain logs and stores the result.
   */
  async events(id: string, options: { sync?: boolean } = {}) {
    let envelopes = store.envelopes(id);
    if (envelopes.length === 0 && options.sync) {
      await syncAgreementEnvelopes(arc, store, id);
      envelopes = store.envelopes(id);
    }
    const seen = new Set<string>();
    const verified = envelopes.map((envelope, index) => {
      const previous = index > 0 ? (envelopes[index - 1] as EventEnvelope) : null;
      const result = verifyEnvelope(envelope, {
        previous,
        agreementId: envelope.agreementId,
        eventSequence: index + 1,
        seen: new Set(seen),
      });
      seen.add(envelope.eventId.toLowerCase());
      return { ...envelope, verification: result };
    });
    return {
      agreementId: envelopes[0]?.agreementId ?? id.toLowerCase(),
      count: envelopes.length,
      head: envelopes.at(-1)?.eventId ?? null,
      // The whole chain is valid only if every link is; one bad record fails the history.
      verified: verified.every((entry) => entry.verification.ok),
      events: verified,
    };
  },

  /**
   * Draft an agreement: policy as data, a Seal policy object created for it, and the exact
   * artifacts the payer needs to register it themselves. Nothing is approved, spent or registered
   * here, and the response names the signer the client must hold.
   */
  async draftAgreement(body: Record<string, unknown>) {
    // The draft and the registration it produces must belong to the same chain. A visitor who picked
    // mainnet on the site must be refused here rather than handed a testnet registration payload.
    const requestedNetwork = parseNetwork(typeof body.network === "string" ? body.network : config.network, "network");
    if (requestedNetwork !== config.network) {
      throw Object.assign(
        new Error(
          `this service is on ${config.network}; a ${requestedNetwork} agreement needs the ${requestedNetwork} service`,
        ),
        { status: 409 },
      );
    }
    const termEpochs = Number(body.termEpochs ?? config.limits.maxTermEpochs);
    if (!Number.isInteger(termEpochs) || termEpochs < 1 || termEpochs > config.limits.maxTermEpochs) {
      throw Object.assign(new Error(`termEpochs must be 1..${config.limits.maxTermEpochs}`), { status: 400 });
    }
    const payer = String(body.payer ?? actors.payer ?? "");
    const payee = String(body.contractor ?? body.payee ?? actors.payee ?? "");
    const verifier = String(body.verifier ?? actors.verifier ?? "");
    for (const [label, value] of [
      ["payer", payer],
      ["contractor", payee],
      ["verifier", verifier],
    ] as const) {
      if (!isAddress(value, { strict: false })) {
        throw Object.assign(new Error(`${label} must be a 0x address, received "${value}"`), { status: 400 });
      }
    }

    const requestedAmounts = Array.isArray(body.amounts) ? (body.amounts as unknown[]).map((a) => String(a)) : null;
    const milestoneCount = requestedAmounts ? requestedAmounts.length : Number(body.milestoneCount ?? 2);
    if (!Number.isInteger(milestoneCount) || milestoneCount < 1 || milestoneCount > 64) {
      throw Object.assign(new Error("an agreement needs 1..64 stages"), { status: 400 });
    }
    const amountPerMilestone = parseUnits(String(body.amountPerMilestone ?? "1"), 6);
    const amounts = requestedAmounts
      ? requestedAmounts.map((a) => parseUnits(a, 6))
      : Array.from({ length: milestoneCount }, () => amountPerMilestone);
    const releaseOnApproval = body.releaseOnApproval === undefined ? true : Boolean(body.releaseOnApproval);
    const agreementEndDays = Number(body.agreementEndDays ?? 10);
    const agreementEnd = BigInt(Math.floor(Date.now() / 1000) + agreementEndDays * 86_400);
    const agreementId = keccak256(toHex(`${String(body.title ?? "agreement")}:${Date.now()}`));
    const policyVersion = 1;
    const commitment = Buffer.from(keccak256(toHex(`${agreementId}:policy:v${policyVersion}`)).slice(2), "hex");
    // A policy compiled from prose carries its own commitment: the rubric's hash IS the registry's
    // policyHash, so the chain stores the freeze and a verifier can prove which rubric it settled.
    const suppliedRubric = body.rubric as Rubric | undefined;
    let policyHash: `0x${string}`;
    if (suppliedRubric) {
      const problems = validateRubric(suppliedRubric);
      if (problems.length > 0) {
        throw Object.assign(new Error(`rubric is not valid: ${problems.join("; ")}`), { status: 400 });
      }
      policyHash = rubricHash(suppliedRubric);
      const claimed = typeof body.policyHash === "string" ? body.policyHash.toLowerCase() : null;
      if (claimed && claimed !== policyHash.toLowerCase()) {
        throw Object.assign(new Error(`policyHash ${claimed} is not the hash of the supplied rubric (${policyHash})`), {
          status: 400,
        });
      }
      store.putRubric(policyHash, suppliedRubric);
    } else {
      policyHash = keccak256(toHex(`${config.sui.packageId}:v${policyVersion}`));
    }

    // Spend guard before the Sui transaction: a draft that cannot be registered must not pay for a Seal
    // policy object first. The demo also caps a single agreement so a mistyped draft cannot sweep the wallet.
    const total = amounts.reduce((sum, a) => sum + a, 0n);
    assertEscrowAllowed({ total, payerBalance: await arc.usdcBalance(payer as `0x${string}`) });
    // Seal is a leg of its own: when it is not available on this network the draft still produces a
    // registration, and it says so, instead of encrypting under a package that cannot decrypt here.
    const sealAvailable = config.sui.available && Boolean(config.sui.packageId);
    const policyObjectId = sealAvailable ? await createSealPolicy(seal, suiKeypair, commitment, [payee, verifier]) : "";

    const milestone = (id: number): MilestoneRecord => ({
      id,
      state: "LOCKED",
      evidenceHash: null,
      blobId: null,
      blobObjectId: null,
      registeredEpoch: null,
      endEpoch: null,
      evidenceExpiresAt: null,
    });

    const agreement: AgreementRecord = {
      agreementId,
      title: String(body.title ?? "untitled"),
      client: payer,
      contractor: payee,
      verifier,
      amounts: amounts.map((a) => a.toString()),
      termEpochs,
      agreementEnd: Number(agreementEnd),
      policyHash,
      policyVersion,
      releaseOnApproval,
      // The legacy rule is kept for agreements without a rubric; a rubric agreement ignores it.
      rule: (body.rule as Rule | undefined) ?? { all: [{ field: "metrics.testsPassing", op: ">=", value: 10 }] },
      ...(suppliedRubric ? { rubric: suppliedRubric } : {}),
      seal: { packageId: config.sui.packageId ?? "", policyObjectId, commitment: `0x${commitment.toString("hex")}` },
      status: "DRAFT",
      createdAt: new Date().toISOString(),
      tx: null,
      milestones: Array.from({ length: milestoneCount }, (_, i) => milestone(i)),
    };
    store.putAgreement(agreement);

    // What the client signs (consent to the terms) and what it sends (the registration call).
    const terms: AgreementTerms = {
      title: agreement.title,
      agreementId,
      payer: payer as `0x${string}`,
      payee: payee as `0x${string}`,
      verifier: verifier as `0x${string}`,
      policyHash,
      policyVersion,
      stageCount: amounts.length,
      amountsHash: keccak256(toHex(amounts.map((a) => a.toString()).join(","))),
      agreementEnd,
    };
    const typedData = {
      domain: eip712Domain(registry, config.arc.chainId),
      types: AGREEMENT_TERMS_TYPES,
      primaryType: "AgreementTerms" as const,
      message: terms,
      digest: hashTypedData({
        domain: eip712Domain(registry, config.arc.chainId),
        types: AGREEMENT_TERMS_TYPES,
        primaryType: "AgreementTerms",
        message: terms,
      }),
    };

    // The wallet's two calls, built here so the page only forwards bytes.
    const calls = registrationCalls({
      registry,
      usdc: config.arc.usdc,
      agreementId,
      payee: payee as `0x${string}`,
      verifier: verifier as `0x${string}`,
      policy: { policyHash, policyVersion, termEpochs, agreementEnd, flags: releaseOnApproval ? 1 : 0, amounts },
      total,
    });

    return {
      ...agreement,
      expectedSigner: payer,
      artifacts: {
        agreementId,
        policyHash,
        policyVersion,
        policyObjectId,
        commitment: agreement.seal.commitment,
        sealPackageId: agreement.seal.packageId,
        amountsHash: terms.amountsHash,
        amounts: amounts.map((a) => a.toString()),
        agreementEnd: Number(agreementEnd),
        termEpochs,
        flags: releaseOnApproval ? 1 : 0,
        totalEscrow: total.toString(),
        payee,
        verifier,
      },
      typedData,
      /**
       * The two calls the payer's own wallet sends, in order. The page does not encode ABI by hand:
       * the service builds the calldata and the browser only signs it.
       */
      transactions: {
        chainId: config.arc.chainId,
        explorer: config.arc.explorer,
        ...calls,
        totalEscrow: total.toString(),
      },
      sealAvailable,
      sealUnavailableReason: sealAvailable ? null : config.sui.unavailableReason,
      sign: { network: NETWORKS[config.arc.network].arc.name, chainId: config.arc.chainId, to: registry },
    };
  },

  /**
   * Record the registration a payer's own wallet sent. The chain is the authority: the registry must
   * name this agreement with this payer before the draft is treated as funded.
   */
  async markRegistered(agreementId: string, body: Record<string, unknown>) {
    if (!isBytes32(agreementId)) {
      throw Object.assign(new Error("agreement id must be 32-byte hex"), { status: 400 });
    }
    const txHash = typeof body.txHash === "string" ? body.txHash.trim() : "";
    if (!isBytes32(txHash)) {
      throw Object.assign(new Error("txHash must be a 32-byte transaction hash"), { status: 400 });
    }
    if (body.chainId !== undefined && Number(body.chainId) !== config.arc.chainId) {
      throw Object.assign(new Error(`registered on chain ${body.chainId}, this service serves ${config.arc.chainId}`), {
        status: 409,
      });
    }
    const agreement = store.getAgreement(agreementId);
    const receipt = await arc.pub.getTransactionReceipt({ hash: txHash as `0x${string}` });
    if (!receipt) throw Object.assign(new Error("the registration transaction is not mined yet"), { status: 409 });
    if (receipt.status !== "success") {
      throw Object.assign(new Error(`the registration transaction reverted (${txHash})`), { status: 409 });
    }
    if (receipt.to?.toLowerCase() !== registry.toLowerCase()) {
      throw Object.assign(new Error(`the transaction did not call the registry ${registry}`), { status: 400 });
    }
    if (receipt.from.toLowerCase() !== agreement.client.toLowerCase()) {
      throw Object.assign(
        new Error(`the transaction was sent by ${receipt.from}, not the agreement's payer ${agreement.client}`),
        { status: 400 },
      );
    }
    const onchain = await arc.agreementOf(agreementId as `0x${string}`);
    if (!onchain.active || onchain.payer.toLowerCase() !== agreement.client.toLowerCase()) {
      throw Object.assign(new Error("the registry does not hold an active agreement with this payer"), { status: 409 });
    }
    Object.assign(agreement, {
      status: "FUNDED",
      tx: { register: txHash, gasUsed: Number(receipt.gasUsed) },
    });
    store.putAgreement(agreement);
    return { ...agreement, chainId: config.arc.chainId, explorer: config.arc.explorer };
  },

  /** Deprecated single-call shape kept for local scripts; it drafts only, exactly like the split route. */
  async createAgreement(body: Record<string, unknown>) {
    const drafted = (await this.draftAgreement(body)) as Record<string, unknown>;
    return { ...drafted, legacy: "POST /api/agreements is deprecated; use POST /api/agreements/draft" };
  },

  /**
   * Seal the evidence and publish the ciphertext to Walrus. Returns the commitment and expiry the
   * payee signs into submitEvidence; the commit itself is the payee's own transaction.
   */
  async uploadEvidence(params: { agreementId: string; milestoneId: number }, body: Record<string, unknown>) {
    const id = params.agreementId;
    const milestoneId = params.milestoneId;
    const body0 = body;
    const agreement = store.getAgreement(id);
    const milestone = agreement.milestones[milestoneId];
    if (!milestone) throw Object.assign(new Error("milestone not found"), { status: 404 });
    // The chain is the authority for preconditions; the index lags by a poll or two.
    const { state } = await arc.stageState(agreement.agreementId, milestoneId);
    if (state !== 2)
      throw Object.assign(new Error(`milestone is ${STAGE_STATE_LABEL[state] ?? state}`), { status: 409 });
    if (!agreement.seal.policyObjectId) {
      throw Object.assign(new Error("this agreement has no Seal policy object; it was not drafted here"), {
        status: 409,
      });
    }

    const manifest =
      (body.manifest as ReturnType<typeof buildManifest> | undefined) ??
      buildManifest({
        agreementId: agreement.agreementId,
        milestoneId,
        submittedBy: agreement.contractor,
        deliverables: (body.deliverables as string[] | undefined) ?? [],
        metrics: (body.metrics as Record<string, number | string> | undefined) ?? {},
      });
    const bytes = manifestBytes(manifest);
    const evidenceHash = evidenceHashOf(manifest);
    const ciphertext = await seal.encrypt({
      packageId: agreement.seal.packageId,
      identity: agreement.seal.commitment,
      data: bytes,
    });
    // The sealed evidence is the real content the challenge stores, so it goes through Morse as an entry
    // in the evidence collection (raw ciphertext bytes, no second encryption). Without Morse configured
    // it stays a raw Walrus blob. Either way the registry's commitment is the same evidenceHash.
    let written: {
      blobId: string;
      blobObjectId: string;
      registeredEpoch: number;
      endEpoch: number;
      storage: string;
      readUrl: string;
    };
    let morsePublish: {
      entryId: number;
      revisionId: number;
      collection: string;
      publicationId: string;
      txDigest: string;
    } | null = null;
    if (morse) {
      const entry = await morse.publishEvidence({
        agreementId: agreement.agreementId,
        milestoneId,
        bytes: ciphertext,
        epochs: agreement.termEpochs,
      });
      // addEntryFromBytes reports the entry, not the blob's epochs; the expiry floor is computed from
      // them, so read the Blob object back and fail loudly rather than guess.
      const blobStorage = await morse.blobStorage(entry.blobObjectId);
      written = {
        blobId: entry.blobId,
        blobObjectId: entry.blobObjectId,
        registeredEpoch: blobStorage.registeredEpoch,
        endEpoch: blobStorage.endEpoch,
        storage: entry.storage,
        readUrl: entry.readUrl,
      };
      morsePublish = {
        entryId: entry.entryId,
        revisionId: entry.revisionId,
        collection: entry.collection,
        publicationId: entry.publicationId,
        txDigest: entry.digest,
      };
    } else {
      written = await storage.write(ciphertext, { epochs: agreement.termEpochs });
    }

    // The registry's field is uint64 unix SECONDS (EvidenceExpiryTooShort checks it against
    // block.timestamp and agreementEnd + DISPUTE_TAIL). Milliseconds would pass both checks and
    // make the floor unenforceable, so this is seconds and assertUnixSeconds is the tripwire.
    const evidenceExpiresAt = assertUnixSeconds(
      evidenceExpirySeconds({
        nowMs: Date.now(),
        registeredEpoch: written.registeredEpoch,
        endEpoch: written.endEpoch,
        epochSeconds: config.limits.epochSeconds,
      }),
      "evidenceExpiresAt",
    );
    const minExpiry = retentionFloorSeconds(agreement.agreementEnd);
    if (evidenceExpiresAt < minExpiry) {
      throw Object.assign(new Error("evidence retention shorter than agreement end + dispute tail; raise termEpochs"), {
        status: 400,
      });
    }

    Object.assign(milestone, {
      evidenceHash,
      blobId: written.blobId,
      blobObjectId: written.blobObjectId,
      registeredEpoch: written.registeredEpoch,
      endEpoch: written.endEpoch,
      evidenceExpiresAt: Number(evidenceExpiresAt),
      ciphertextBytes: ciphertext.length,
      plaintextBytes: bytes.length,
    });
    store.putAgreement(agreement);
    return {
      agreementId: id,
      milestone,
      // Only the payee can commit this commitment; the console refuses to proceed without that key.
      expectedSigner: agreement.contractor,
      blobIds: [written.blobId],
      evidenceHash,
      evidenceExpiresAt: Number(evidenceExpiresAt),
      manifest,
      // Which content path stored the ciphertext — `walrus-mainnet` for a bare blob — and the Morse entry
      // when it went through Morse. `walrus` carries the blob id, its network and its read-back URL.
      via: written.storage ?? (morse ? "morse" : "walrus"),
      morse: morsePublish,
      storage: written.storage ?? null,
      readUrl: written.readUrl ?? null,
      walrus: written,
      ciphertextBytes: ciphertext.length,
      plaintextBytes: bytes.length,
      commit: {
        to: registry,
        function: "submitEvidence(bytes32,uint32,bytes32,uint64)",
        args: [agreement.agreementId, milestoneId, evidenceHash, Number(evidenceExpiresAt)],
      },
    };
  },

  /** Deprecated path shape: same body semantics, keyed by agreement + stage in the URL. */
  async submitEvidence({ id, m }: { id: string; m: string }, body: Record<string, unknown>) {
    const uploaded = (await this.uploadEvidence({ agreementId: id, milestoneId: Number(m) }, body)) as Record<
      string,
      unknown
    >;
    return { ...uploaded, legacy: "use POST /api/evidence/upload" };
  },

  /**
   * Record a commit the payee already sent. Reads the transaction back from Arc and indexes the
   * stage from the event, so the API never takes the caller's word for what happened.
   */
  async commitEvidence(body: Record<string, unknown>) {
    const milestoneRef = String(body.milestoneId ?? body.id ?? "");
    const [agreementId, stagePart] = milestoneRef.includes(":")
      ? milestoneRef.split(":")
      : [String(body.agreementId ?? ""), String(body.stageId ?? "0")];
    // Agreement ids are bytes32 commitments, not addresses.
    if (!/^0x[0-9a-fA-F]{64}$/.test(agreementId ?? "")) {
      throw Object.assign(new Error("commit needs a bytes32 agreementId or a milestoneId of <agreementId>:<stage>"), {
        status: 400,
      });
    }
    const txHash = String(body.txHash ?? "");
    if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
      throw Object.assign(new Error("commit needs the txHash the payee signed"), { status: 400 });
    }
    const agreement = store.getAgreement(agreementId as string);
    const receipt = await arc.pub.getTransactionReceipt({ hash: txHash as `0x${string}` });
    if (receipt.status !== "success") {
      throw Object.assign(new Error("that transaction reverted on Arc"), { status: 422 });
    }
    if (receipt.from.toLowerCase() !== agreement.contractor.toLowerCase()) {
      throw Object.assign(new Error(`evidence must be committed by the payee ${agreement.contractor}`), {
        status: 403,
      });
    }
    const logged = receipt.logs.some(
      (log) => log.address.toLowerCase() === registry.toLowerCase() && log.topics[0] !== undefined,
    );
    if (!logged) {
      throw Object.assign(new Error("that transaction emitted no registry event"), { status: 422 });
    }
    // The stage itself is authoritative on chain; mirror it into the index immediately.
    const onChain = await arc.stageState(agreementId as `0x${string}`, Number(stagePart));
    store.updateAgreement(agreementId as string, (record) => {
      const stage = record.milestones[Number(stagePart)];
      if (!stage) return;
      stage.state = STAGE_STATE_LABEL[onChain.state] ?? stage.state;
      stage.evidenceHash = (onChain.evidenceHash as `0x${string}`) || stage.evidenceHash;
      stage.submitTx = txHash;
    });
    return {
      agreementId,
      milestoneId: Number(stagePart),
      txHash,
      signer: receipt.from,
      stage: store.getAgreement(agreementId as string).milestones[Number(stagePart)],
    };
  },

  /**
   * Compile agreement prose into a rubric. No model output is trusted: every proposal is grounded
   * against the agreement's own sentences, and anything ungrounded or ambiguous is refused.
   */
  async compilePolicy(body: Record<string, unknown>) {
    const agreement = String(body.agreement ?? "");
    const attachments = Array.isArray(body.attachments)
      ? (body.attachments as Array<Record<string, unknown>>).map((attachment) => ({
          name: String(attachment.name ?? "attachment"),
          ...(attachment.type ? { type: String(attachment.type) } : {}),
          ...(typeof attachment.text === "string" ? { text: attachment.text } : {}),
        }))
      : [];
    const compiler = selectCompiler();
    let result: CompileResult;
    try {
      result = await compileAgreement({ agreement, attachments }, compiler);
    } catch (error) {
      // A model that cannot be reached is a refusal with a reason, not a 500 that hides the compiler.
      result = refusedCompile(compiler.id, `the ${compiler.id} compiler failed: ${(error as Error).message}`);
    }
    if (result.policyHash && result.rubric) store.putRubric(result.policyHash, result.rubric);
    // A signable document needs an agreement id, so it is rendered only when the caller supplies one.
    const agreementId =
      typeof body.agreementId === "string" && /^0x[0-9a-fA-F]{64}$/.test(body.agreementId)
        ? (body.agreementId as `0x${string}`)
        : null;
    const rendered =
      result.rubric && agreementId
        ? renderRubric(result.rubric, {
            agreementId,
            compiler: result.compiler,
            model: describeCompiler().model,
          })
        : null;
    return {
      ...result,
      ...(rendered ? { rendered } : {}),
      // What the parties must do next, stated once so a caller does not have to infer it.
      next:
        result.status === "compiled"
          ? "answer nothing; sign this rubric by registering an agreement whose policyHash is policyHash"
          : result.status === "needs_clarification"
            ? "answer every clarify question, amend the agreement, and compile again"
            : "fix the refused sentences and compile again",
    };
  },

  /** Decrypt, evaluate the policy rule, and hand the verifier the exact payload to sign. */
  async evaluate({ id, m }: { id: string; m: string }) {
    const agreement = store.getAgreement(id);
    const { state, evidenceHash } = await arc.stageState(agreement.agreementId, Number(m));
    if (state !== 3) {
      throw Object.assign(
        new Error(`milestone is ${STAGE_STATE_LABEL[state] ?? state}, evidence must be submitted first`),
        {
          status: 409,
        },
      );
    }
    // A rubric agreement is settled by the rubric the parties signed, looked up by its hash.
    const rubric = store.getRubric(agreement.policyHash);
    const result = await evaluateEvidence({
      agreement,
      milestoneId: Number(m),
      onChainEvidenceHash: evidenceHash as `0x${string}`,
      arc,
      seal,
      walrus: storage,
      suiAddress: suiKeypair.toSuiAddress(),
      suiKeypair,
      rubric,
      producerSecrets: config.producerSecrets,
      model: selectCompiler().id,
    });
    const typedData = {
      domain: eip712Domain(registry, config.arc.chainId),
      types: ATTESTATION_TYPES,
      primaryType: "EventAttestation" as const,
      message: result.attestation,
      digest: hashTypedData({
        domain: eip712Domain(registry, config.arc.chainId),
        types: ATTESTATION_TYPES,
        primaryType: "EventAttestation",
        message: result.attestation,
      }),
    };
    return {
      ...result,
      // Only the verifier's key may sign this; the console checks before it asks for a signature.
      expectedSigner: agreement.verifier,
      typedData,
      sign: { network: NETWORKS[config.arc.network].arc.name, chainId: config.arc.chainId, to: registry },
    };
  },

  /**
   * Adjudicate one clause of a submitted milestone.
   *
   * The evidence the juror may quote is the milestone's committed manifest, decrypted and checked
   * against its Arc commitment on the way in. A ref outside the manifest is refused at the door, so a
   * caller cannot feed the juror text the agreement never bound — for `attachment:` refs the item's
   * text is supplied by the caller (the v1 manifest carries names, not bodies) and is reported as
   * `source: "supplied"` rather than passed off as manifest content.
   *
   * Nothing here signs: the verdict and the payload go back, and the verifier's key signs.
   */
  async adjudicate({ id, m }: { id: string; m: string }, body: Record<string, unknown>, options: { appeal: boolean }) {
    const agreement = store.getAgreement(id);
    const milestoneId = Number(m);
    if (!Number.isInteger(milestoneId) || milestoneId < 0) {
      throw Object.assign(new Error(`"${m}" is not a milestone id`), { status: 400 });
    }
    const { state, evidenceHash } = await arc.stageState(agreement.agreementId, milestoneId);
    if (state !== 3) {
      throw Object.assign(
        new Error(`milestone is ${STAGE_STATE_LABEL[state] ?? state}, evidence must be submitted first`),
        { status: 409 },
      );
    }
    const milestone = agreement.milestones.find((entry) => entry.id === milestoneId);
    if (!milestone?.blobId) throw Object.assign(new Error("milestone has no evidence blob"), { status: 409 });

    const manifest = await readEvidence(
      {
        agreementId: agreement.agreementId,
        milestoneId,
        seal: agreement.seal,
        blobId: milestone.blobId,
        onChainEvidenceHash: evidenceHash as `0x${string}`,
      },
      { seal, walrus: storage, suiAddress: suiKeypair.toSuiAddress(), suiKeypair },
    );

    const committed = committedEvidenceRefs(manifest);
    const requested = Array.isArray(body.evidence) ? (body.evidence as Array<Record<string, unknown>>) : [];
    if (requested.length === 0) {
      throw Object.assign(new Error("evidence must name at least one ref from the committed manifest"), {
        status: 400,
      });
    }
    const evidence = requested.map((raw, index) => {
      const ref = typeof raw?.ref === "string" ? raw.ref.trim() : "";
      const available = committed.get(ref);
      if (!ref || available === undefined) {
        throw Object.assign(
          new Error(
            `evidence ref ${index + 1} ("${ref}") is not in the committed manifest; available: ${[...committed.keys()].join(", ")}`,
          ),
          { status: 422 },
        );
      }
      // A manifest-derived ref uses the server's own text; an attachment's body is the caller's.
      const supplied = typeof raw.text === "string" ? raw.text : undefined;
      if (available === null && !supplied) {
        throw Object.assign(
          new Error(`evidence ref "${ref}" carries no text here: supply the item's text with the ref`),
          { status: 422 },
        );
      }
      return {
        ref,
        text: available ?? supplied,
        source: available === null ? ("supplied" as const) : ("manifest" as const),
        ...(typeof raw.mime === "string" ? { mime: raw.mime } : {}),
        ...(typeof raw.url === "string" ? { url: raw.url } : {}),
      };
    });

    const clause = typeof body.clause === "string" ? body.clause : "";
    const input = {
      clause,
      evidence: evidence.map(({ ref, text, mime, url }) => ({
        ref,
        text: text ?? undefined,
        ...(mime ? { mime } : {}),
        ...(url ? { url } : {}),
      })),
      ...(typeof body.gradingScale === "string" ? { gradingScale: body.gradingScale } : {}),
      ...(typeof body.context === "string" ? { context: body.context } : {}),
    };

    // The chain is the authority for the policy the verifier signs against.
    const onChain = await arc.policyOf(agreement.agreementId).catch(() => null);
    const policyHash = (onChain?.hash ?? agreement.policyHash) as `0x${string}`;
    const policyVersion = onChain?.version ?? agreement.policyVersion;
    const actionSequence = BigInt(await arc.nextSequence(agreement.agreementId));
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
    const history = deriveHistory(await arc.agreementLogs(agreement.agreementId), {
      observedAt: new Date().toISOString(),
    });
    const previousEventId = headOf(history.envelopes)?.eventId ?? null;

    const primary = await adjudicate(input, { model: requireJuror() });
    const eventId = deriveAttestationEventId({
      agreementId: agreement.agreementId,
      milestoneId,
      eventType: primary.verdict.decision === "reject" ? "MILESTONE_REJECTED" : "MILESTONE_VERIFIED",
      actionSequence,
      evidenceCommitment: evidenceHash as `0x${string}`,
      previousEventId,
      policyHash,
      policyVersion,
    });
    const build = (adjudication: typeof primary) => {
      const payload = gradedAttestation({
        eventId,
        agreementId: agreement.agreementId,
        milestoneId,
        evidenceHash: evidenceHash as `0x${string}`,
        policyHash,
        policyVersion,
        actionSequence,
        deadline,
        verdict: adjudication.verdict,
        verdictHash: adjudication.content.hash,
      });
      return {
        verdict: adjudication.verdict,
        grounding: adjudication.grounding,
        content: adjudication.content,
        attestationPayload: payload,
        // What a graded registry verifies; releaseBps and verdictHash are inside the signature.
        typedData: gradedTypedData(eip712Domain(registry, config.arc.chainId), payload),
        // The frozen v1.1 struct over the same base fields — signable against today's registry.
        baseTypedData: frozenTypedData(eip712Domain(registry, config.arc.chainId), payload),
      };
    };

    const result = build(primary);
    // The appeal is a hook: a second, stricter read (or a second model) returned beside the first.
    // Nothing here decides which one settles; that is the arbitration this seam leaves unbuilt.
    let appeal: (ReturnType<typeof build> & { disagrees: boolean }) | undefined;
    if (options.appeal) {
      const second = build(await adjudicate(input, { model: appealModel(), strict: true }));
      appeal = {
        ...second,
        disagrees:
          second.verdict.decision !== result.verdict.decision ||
          second.verdict.releaseBps !== result.verdict.releaseBps,
      };
    }

    return {
      milestoneId,
      evidence: evidence.map(({ ref, source }) => ({ ref, source })),
      ...result,
      previousEventId,
      expectedSigner: agreement.verifier,
      sign: { network: NETWORKS[config.arc.network].arc.name, chainId: config.arc.chainId, to: registry },
      ...(appeal ? { appeal } : {}),
    };
  },

  /**
   * The create-and-settle demo: a real graded settlement on Arc testnet in one request. Refuses
   * anything but testnet, keeps the escrow tiny, and reports the storage leg as pending instead of
   * pretending a Walrus write happened.
   */
  async demoRun(body: Record<string, unknown>, meta: { ip: string }) {
    const runner = demoRunnerFor();
    if (!runner) {
      throw Object.assign(new Error("the demo runner needs DEMO_PAYER_KEY, DEMO_PAYEE_KEY and DEMO_VERIFIER_KEY"), {
        status: 503,
      });
    }
    const result = await runner.run(body as unknown as DemoRunInput, meta);
    // Recorded after the run finished, never before: an entry must describe a settlement that happened.
    const kept = runLedger.record(result);
    return {
      ...result,
      replay: kept
        ? { run: `/api/demo/runs/${result.runId}`, agreement: `/api/demo/agreements/${result.agreementId}` }
        : null,
    };
  },

  getDemoRun(runId: string) {
    return runLedger.byRunId(runId);
  },

  getDemoRunByAgreement(agreementId: string) {
    return runLedger.byAgreementId(agreementId);
  },

  /**
   * The payee's answer on an agreement that is waiting for it. The signer is checked against the
   * payee the run registered, so a page cannot sign for somebody else; a decline is recorded and
   * nothing starts.
   */
  async demoAcceptance(agreementId: string, body: Record<string, unknown>) {
    const run = runLedger.byAgreementId(agreementId);
    if (!run) {
      throw Object.assign(
        new Error("no recent demo run settled that agreement; only runs this service recorded are replayable"),
        { status: 404 },
      );
    }
    if (!run.awaitingAcceptance) {
      throw Object.assign(new Error("this agreement is not waiting on a signature"), { status: 409 });
    }
    const signer = typeof body.signer === "string" ? body.signer.trim() : "";
    if (!/^0x[0-9a-fA-F]{40}$/.test(signer)) {
      throw Object.assign(new Error("signer must be the 0x address whose signature this records"), { status: 400 });
    }
    if (signer.toLowerCase() !== run.actors.payee.toLowerCase()) {
      throw Object.assign(
        new Error(
          `only the payee can sign this agreement; the payee is ${run.actors.payee}, not ${signer}. Nothing was recorded.`,
        ),
        { status: 403 },
      );
    }
    const at = new Date().toISOString();
    if (body.decision === "decline") {
      const declined: DemoRunResult = {
        ...run,
        acceptance: {
          ...run.acceptance,
          state: "declined",
          at,
          txHash: null,
          reason: "the payee declined the agreement",
        },
        timeline: [
          ...run.timeline,
          { at, actor: "payee", action: "decline", detail: "The payee declined the terms. Nothing started." },
        ],
      };
      runLedger.record(declined);
      return declined;
    }
    if (body.decision !== undefined && body.decision !== "accept") {
      throw Object.assign(new Error('decision is either "accept" or "decline"'), { status: 400 });
    }
    const runner = demoRunnerFor();
    if (!runner) {
      throw Object.assign(new Error("the demo runner needs DEMO_PAYER_KEY, DEMO_PAYEE_KEY and DEMO_VERIFIER_KEY"), {
        status: 503,
      });
    }
    const txHash =
      typeof body.txHash === "string" && /^0x[0-9a-fA-F]{64}$/.test(body.txHash)
        ? (body.txHash.toLowerCase() as `0x${string}`)
        : undefined;
    const completed = await runner.complete(run, txHash ? { acceptedTxHash: txHash } : {});
    runLedger.record(completed);
    return completed;
  },

  demoStatus() {
    const keys = demoKeypair();
    const testnet = config.arc.network === "testnet";
    return {
      configured: Boolean(keys) && testnet,
      available: testnet,
      reason: testnet ? null : "the demo runner is testnet only; a mainnet agreement is funded by the visitor's wallet",
      missingKeys: keys
        ? []
        : ["DEMO_PAYER_KEY", "DEMO_PAYEE_KEY", "DEMO_VERIFIER_KEY"].filter((name) => !process.env[name]),
      chainId: DEMO_CHAIN_ID,
      registry: demoRegistry,
      explorer: config.arc.explorer,
      defaultReleaseUsdc: "0.02",
      maxReleaseUsdc: "0.05",
      // How many recent runs a page can still replay. In memory, so a restart empties it.
      recordedRuns: runLedger.size(),
      // Where a demo's document pack is written. A bare Walrus blob on mainnet is labelled as one.
      storage: morse ? `morse-${config.morse.network}` : storage.storage,
    };
  },

  demoActors() {
    return {
      payer: actors.payer,
      payee: actors.payee,
      verifier: actors.verifier,
      walrusWriter: storage.address,
      registry,
    };
  },

  /** Walrus epoch clock so the console can show retention windows without guessing. */
  async walrusClock() {
    // Walrus epochs follow Sui epochs; the public JSON-RPC is retired, so read it over gRPC.
    const { systemState } = await seal.suiClient.core.getCurrentSystemState();
    const nowMs = Date.now();
    const epoch = Number(systemState.epoch);
    const epochStartMs = Number(systemState.epochStartTimestampMs ?? nowMs);
    const epochDurationMs = Number(
      (systemState.parameters as { epochDurationMs?: string | number } | undefined)?.epochDurationMs ??
        config.limits.epochSeconds * 1000,
    );
    const epochEndMs = epochStartMs + epochDurationMs;
    return {
      source: "sui:getCurrentSystemState",
      epoch,
      epochStartMs,
      epochEndMs,
      epochDurationMs,
      nowMs,
      secondsToNextEpoch: Math.max(0, Math.round((epochEndMs - nowMs) / 1000)),
      secondsPerEpoch: Math.round(epochDurationMs / 1000),
      maxTermEpochs: config.limits.maxTermEpochs,
      disputeTailSeconds: config.limits.disputeTailSeconds,
      maxRetentionEndEpoch: epoch + config.limits.maxTermEpochs,
      // Limits the client-side preflight uses; the service enforces the escrow one itself.
      limits: {
        maxEscrowPerAgreement: MAX_ESCROW_PER_AGREEMENT.toString(),
        maxWithdrawPerCall: MAX_WITHDRAW_PER_CALL.toString(),
      },
    };
  },
};

/**
 * One live read before serving: the RPC must answer the chain the config declares, and the registry
 * must have code. An unreachable RPC is a warning, because a network blip must not stop the service; a
 * wrong chain or a codeless registry is fatal, because both would sign against the wrong contract.
 */
async function verifyLiveNetwork(): Promise<void> {
  const chainId = await Promise.race([
    arc.pub.getChainId(),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("no answer within 10s")), 10_000).unref()),
  ]).catch((error: unknown) => {
    console.warn(JSON.stringify({ bootCheck: "rpc-unreachable", rpc: config.arc.rpc, error: String(error) }));
    return null;
  });
  if (chainId === null) return;
  if (Number(chainId) !== config.arc.chainId) {
    fail(
      `ARC_RPC ${config.arc.rpc} answers chain ${chainId}, but ${config.arc.network} is chain ${config.arc.chainId}`,
    );
  }
  const code = await arc.pub.getCode({ address: registry }).catch(() => null);
  if (code === null) {
    console.warn(JSON.stringify({ bootCheck: "registry-read-failed", registry }));
    return;
  }
  if (!code || code === "0x") {
    fail(`no contract at REGISTRY_ADDRESS ${registry} on chain ${config.arc.chainId}`);
  }
}
await verifyLiveNetwork();

subscriber.start();
// Check the writer's funding at boot and every 10 minutes after: the warnings go to the log as well as
// to /health, so a drying wallet shows up even when nobody is reading the endpoint.
void wallet.refresh();
setInterval(() => void wallet.refresh(), 10 * 60_000).unref();
const { server } = createApi(api, subscriber, config.port, {
  apiTokens: {
    party: config.apiTokens.party,
    verifier: config.apiTokens.verifier,
    admin: config.apiTokens.admin,
    demo: config.apiTokens.demo,
    demoAgreementId: config.apiTokens.demoAgreementId,
    demoRateLimit: config.apiTokens.demoRateLimit,
    public: config.apiTokens.public,
    publicRateLimit: config.apiTokens.publicRateLimit,
  },
});
server.listen(config.port, () => {
  console.log(
    JSON.stringify({
      listening: config.port,
      registry,
      storageWriter: storage.address,
      storage: { network: storage.network, label: storage.storage, aggregator: storage.aggregator },
      morsePublication: morse?.publicationId ?? null,
      network: config.network,
      chainId: config.arc.chainId,
      signs: false,
    }),
  );
});
