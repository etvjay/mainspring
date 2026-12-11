import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ATTESTATION_TYPEHASH,
  ATTESTATION_TYPES,
  ATTESTATION_TYPE_STRING,
  DOMAIN_TYPEHASH,
  eip712Domain,
} from "@mainspring/shared";
import { concat, encodeAbiParameters, hashTypedData, keccak256, recoverTypedDataAddress, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import {
  type AutoVerifyConfig,
  Refusal,
  assertPolicyDocumentMatches,
  parseConfig,
  policyDocument,
} from "../../scripts/auto-verify/config.ts";
import {
  buildCiManifest,
  collectFiles,
  parseForgeReport,
  parseVitestReport,
} from "../../scripts/auto-verify/manifest.ts";
import {
  type ChainPort,
  type PipelineDeps,
  STAGE,
  attestationDigest,
  attestationTypedData,
  runAutoVerify,
} from "../../scripts/auto-verify/pipeline.ts";
import { policyDocumentHash } from "../src/policy/document.ts";

const REGISTRY = "0xe061688ea455d9b13801f7b52b99407d9514ad62" as const;
const AGREEMENT = `0x${"ab".repeat(32)}` as const;
const VERIFIER_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as const;
const OTHER_KEY = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a" as const;
const CONTRACTOR = privateKeyToAccount(OTHER_KEY).address;
const VERIFIER = privateKeyToAccount(VERIFIER_KEY).address;

const RULE = { all: [{ field: "metrics.testsPassing", op: ">=" as const, value: 1 }] };

function testConfig(overrides: Partial<AutoVerifyConfig> = {}): AutoVerifyConfig {
  const base: AutoVerifyConfig = {
    name: "test",
    network: { chainId: 5042002, registry: REGISTRY },
    agreement: { id: AGREEMENT, stage: 0, verifier: VERIFIER, contractor: CONTRACTOR },
    policy: { version: 1, hash: "0x", rule: RULE },
    seal: {
      packageId: "0x9b5adb9c0d9ec20944014ebdf07eb7915a1471122c7a2c5b41574c2ce54e2af0",
      policyObjectId: "0x27bc9ea3f9d2cf0a22c5b400ced6f3488b81d23ea13659a6f174d408e11dae16",
      commitment: `0x${"cd".repeat(32)}`,
    },
    retention: { termEpochs: 41, agreementEnd: 1_800_000_000 },
    evidence: { paths: ["backend/src"] },
  };
  const merged = { ...base, ...overrides };
  merged.policy = { ...base.policy, ...(overrides.policy ?? {}) };
  merged.policy.hash = policyDocumentHash(policyDocument(merged));
  return merged;
}

function manifest(testsPassing = 12) {
  return buildCiManifest({
    agreementId: AGREEMENT,
    milestoneId: 0,
    submittedBy: CONTRACTOR,
    commit: "f8a2a0b",
    submittedAt: "2026-12-10T08:00:00Z",
    files: [{ path: "backend/src/a.ts", size: 10, sha256: "a".repeat(64) }],
    tests: { passed: testsPassing, failed: 0, files: 3 },
  });
}

interface FakeChain extends ChainPort {
  calls: string[];
  stages: Map<number, { state: number; evidenceHash: `0x${string}` }>;
  attests: Array<{ action: number; actionSequence: bigint; signature: `0x${string}` }>;
  setPolicy(policy: { hash: `0x${string}`; version: number }): void;
}

function fakeChain(config: AutoVerifyConfig, options: { state?: number } = {}): FakeChain {
  const evidenceHash = `0x${"11".repeat(32)}` as `0x${string}`;
  let policy = { hash: config.policy.hash, version: config.policy.version };
  const stages = new Map([[config.agreement.stage, { state: options.state ?? STAGE.OPEN, evidenceHash }]]);
  const calls: string[] = [];
  const attests: FakeChain["attests"] = [];
  return {
    calls,
    stages,
    attests,
    setPolicy(next) {
      policy = next;
    },
    async agreement() {
      calls.push("agreement");
      return { verifier: config.agreement.verifier, active: true };
    },
    async policy() {
      calls.push("policy");
      return policy;
    },
    async stage(_id, stage) {
      calls.push("stage");
      return stages.get(stage) ?? { state: STAGE.NONE, evidenceHash: "0x" as `0x${string}` };
    },
    async nextSequence() {
      calls.push("nextSequence");
      return 2n;
    },
    async submitEvidence(args) {
      calls.push("submitEvidence");
      stages.set(args.stage, { state: STAGE.SUBMITTED, evidenceHash: args.evidenceHash });
      return { hash: `0x${"22".repeat(32)}` as `0x${string}`, gasUsed: 1000 };
    },
    async attest(payload, signature) {
      calls.push("attest");
      attests.push({ action: payload.action, actionSequence: payload.actionSequence, signature });
      stages.set(payload.milestoneId, {
        state: payload.action === 1 ? STAGE.SETTLED : STAGE.REJECTED,
        evidenceHash: payload.evidenceHash,
      });
      return { hash: `0x${"33".repeat(32)}` as `0x${string}`, gasUsed: 2000 };
    },
  };
}

function deps(config: AutoVerifyConfig, chain: FakeChain, options: { approved?: boolean; publish?: boolean } = {}) {
  const evidenceHash = `0x${"11".repeat(32)}` as `0x${string}`;
  const events: Array<Record<string, unknown>> = [];
  const value: PipelineDeps = {
    chain,
    async publish() {
      if (options.publish === false) throw new Error("publish must not run");
      chain.stages.set(config.agreement.stage, { state: STAGE.SUBMITTED, evidenceHash });
      return {
        blobId: "blob-1",
        evidenceHash,
        evidenceExpiresAt: 1_900_000_000,
        bytes: 100,
        ciphertextBytes: 108,
        write: { blobId: "blob-1", registeredEpoch: 607, endEpoch: 648 },
      };
    },
    async evaluate({ onChainEvidenceHash }) {
      const approved = options.approved ?? true;
      return {
        milestoneId: config.agreement.stage,
        approved,
        action: approved ? 1 : 2,
        rule: { approved, conditions: [], evaluatedAt: "2026-12-10T00:00:00Z" },
        manifest: manifest(),
        clauses: [],
        previousEventId: null,
        attestation: {
          eventId: `0x${"44".repeat(32)}` as `0x${string}`,
          agreementId: config.agreement.id,
          milestoneId: config.agreement.stage,
          action: approved ? 1 : 2,
          evidenceHash: onChainEvidenceHash,
          policyHash: config.policy.hash,
          policyVersion: config.policy.version,
          actionSequence: 2n,
          deadline: 1_900_000_000n,
        },
        timings: { decryptAndEvaluateMs: 1 },
      };
    },
    signer: {
      address: VERIFIER,
      signTypedData: (typed) => privateKeyToAccount(VERIFIER_KEY).signTypedData(typed),
    },
    registrar: { address: CONTRACTOR },
    now: () => 1_890_000_000_000,
    log: (event) => events.push(event),
  };
  return value;
}

describe("the payload the workflow signs", () => {
  const config = testConfig();
  const payload = {
    eventId: `0x${"44".repeat(32)}` as `0x${string}`,
    agreementId: AGREEMENT,
    milestoneId: 0,
    action: 1,
    evidenceHash: `0x${"11".repeat(32)}` as `0x${string}`,
    policyHash: config.policy.hash,
    policyVersion: 1,
    actionSequence: 7n,
    deadline: 1_900_000_000n,
  };

  it("hashes to the same digest the registry computes, byte for byte", () => {
    expect(keccak256(toHex(ATTESTATION_TYPE_STRING))).toBe(ATTESTATION_TYPEHASH);

    // The registry's own arithmetic: abi.encode of the typehash and fields, then the domain separator.
    const domainSeparator = keccak256(
      encodeAbiParameters(
        [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }, { type: "address" }],
        [
          DOMAIN_TYPEHASH,
          keccak256(toHex("ReactiveEventProtocol")),
          keccak256(toHex("1")),
          BigInt(config.network.chainId),
          REGISTRY,
        ],
      ),
    );
    const structHash = keccak256(
      encodeAbiParameters(
        [
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "uint32" },
          { type: "uint8" },
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "uint32" },
          { type: "uint64" },
          { type: "uint64" },
        ],
        [
          ATTESTATION_TYPEHASH,
          payload.eventId,
          payload.agreementId,
          payload.milestoneId,
          payload.action,
          payload.evidenceHash,
          payload.policyHash,
          payload.policyVersion,
          payload.actionSequence,
          payload.deadline,
        ],
      ),
    );
    const solidityDigest = keccak256(concat(["0x1901", domainSeparator, structHash]));

    expect(attestationDigest(config, payload)).toBe(solidityDigest);
    expect(hashTypedData(attestationTypedData(config, payload))).toBe(solidityDigest);
  });

  it("recovers to the agreement's verifier and to nobody else", async () => {
    const signature = await privateKeyToAccount(VERIFIER_KEY).signTypedData(attestationTypedData(config, payload));
    expect(await recoverTypedDataAddress({ ...attestationTypedData(config, payload), signature })).toBe(VERIFIER);

    // A different policy version is a different digest: the registry's signature check would fail.
    const other = testConfig({ policy: { version: 2, hash: "0x", rule: RULE } });
    expect(attestationDigest(other, { ...payload, policyVersion: 2 })).not.toBe(attestationDigest(config, payload));
  });

  it("matches the frozen type list the shared package exports", () => {
    expect(ATTESTATION_TYPES.EventAttestation.map((field) => field.name)).toEqual([
      "eventId",
      "agreementId",
      "milestoneId",
      "action",
      "evidenceHash",
      "policyHash",
      "policyVersion",
      "actionSequence",
      "deadline",
    ]);
    expect(eip712Domain(REGISTRY).name).toBe("ReactiveEventProtocol");
  });
});

describe("the committed forge fixture", () => {
  // contract/test/AutoVerifierAttestation.t.sol pins these constants; this test is the other half of
  // that pair. If the payload builder, the domain, or the type list drifts, one of the two fails.
  const config = testConfig();
  const fixture = {
    eventId: `0x${"44".repeat(32)}` as `0x${string}`,
    agreementId: `0x${"ab".repeat(32)}` as `0x${string}`,
    milestoneId: 0,
    action: 1,
    evidenceHash: `0x${"11".repeat(32)}` as `0x${string}`,
    policyHash: config.policy.hash,
    policyVersion: 1,
    actionSequence: 7n,
    deadline: 1_900_000_000n,
  };

  it("is the payload this builder signs", async () => {
    expect(config.policy.hash).toBe("0x0f3e3ab8abe1a81765ee780e57dce125d05f8ef2796f8b9e69c3bc0565159d25");
    expect(attestationDigest(config, fixture)).toBe(
      "0x0650fbc33c367ca44d416638977c706e2f1f552d2bf82e2bd87d25898de08da1",
    );
    const signature = await privateKeyToAccount(VERIFIER_KEY).signTypedData(attestationTypedData(config, fixture));
    expect(signature).toBe(
      "0x5b58734aa590b3db750ccb9e8cc2480b2dd8f90289e6adb631b29e8c406d124641e13be8237ef6b39c81bfff2aff81038030e23524248bfe6703c437631534241b",
    );
  });
});

describe("runAutoVerify", () => {
  it("commits, evaluates and attests an approval once", async () => {
    const config = testConfig();
    const chain = fakeChain(config);
    const summary = await runAutoVerify({ config, manifest: manifest(), dryRun: false }, deps(config, chain));

    expect(summary.outcome).toBe("attested");
    expect(summary.stage).toMatchObject({ beforeName: "OPEN", afterName: "SETTLED" });
    expect(chain.calls).toContain("submitEvidence");
    expect(chain.attests).toHaveLength(1);
    expect(chain.attests[0]?.action).toBe(1);
    expect(summary.txs.map((tx) => tx.step)).toEqual(["submitEvidence", "attest"]);
    expect(summary.attestation?.signature).toMatch(/^0x[0-9a-f]{130}$/);
  });

  it("is a no-op on a second run, with no transaction of any kind", async () => {
    const config = testConfig();
    const chain = fakeChain(config, { state: STAGE.SETTLED });
    const summary = await runAutoVerify(
      { config, manifest: manifest(), dryRun: false },
      deps(config, chain, { publish: false }),
    );

    expect(summary.outcome).toBe("noop");
    expect(summary.txs).toEqual([]);
    expect(chain.attests).toHaveLength(0);
    expect(chain.calls).not.toContain("submitEvidence");
    expect(chain.calls).not.toContain("attest");
  });

  it("refuses when the chain carries another policy version", async () => {
    const config = testConfig();
    const chain = fakeChain(config);
    chain.setPolicy({ hash: config.policy.hash, version: 2 });
    await expect(
      runAutoVerify({ config, manifest: manifest(), dryRun: false }, deps(config, chain)),
    ).rejects.toMatchObject({ code: "policy_version_mismatch" });
    expect(chain.calls).not.toContain("submitEvidence");
    expect(chain.attests).toHaveLength(0);
  });

  it("refuses when the chain carries another policy hash", async () => {
    const config = testConfig();
    const chain = fakeChain(config);
    chain.setPolicy({ hash: `0x${"99".repeat(32)}` as `0x${string}`, version: config.policy.version });
    await expect(
      runAutoVerify({ config, manifest: manifest(), dryRun: false }, deps(config, chain)),
    ).rejects.toMatchObject({ code: "policy_hash_mismatch" });
  });

  it("refuses when the config's hash does not commit to its own rule", async () => {
    const config = testConfig();
    config.policy.hash = `0x${"77".repeat(32)}` as `0x${string}`;
    const chain = fakeChain(config);
    await expect(
      runAutoVerify({ config, manifest: manifest(), dryRun: false }, deps(config, chain)),
    ).rejects.toBeInstanceOf(Refusal);
    expect(chain.calls).toEqual([]);
  });

  it("refuses when the decrypted evidence does not hash to the chain commitment", async () => {
    const config = testConfig();
    const chain = fakeChain(config);
    const base = deps(config, chain);
    const failing: PipelineDeps = {
      ...base,
      async evaluate() {
        throw Object.assign(new Error("evidence hash mismatch: ciphertext does not match the Arc commitment"), {
          status: 422,
        });
      },
    };
    await expect(runAutoVerify({ config, manifest: manifest(), dryRun: false }, failing)).rejects.toThrow(
      /evidence hash mismatch/,
    );
    expect(chain.attests).toHaveLength(0);
  });

  it("refuses to sign when the key is not the agreement's verifier", async () => {
    const config = testConfig();
    const chain = fakeChain(config);
    const wrong: PipelineDeps = {
      ...deps(config, chain),
      signer: { ...deps(config, chain).signer, address: CONTRACTOR },
    };
    await expect(runAutoVerify({ config, manifest: manifest(), dryRun: false }, wrong)).rejects.toMatchObject({
      code: "signer_not_verifier",
    });
  });

  it("attests a REJECT when the rule fails, rather than staying silent", async () => {
    const config = testConfig();
    const chain = fakeChain(config);
    const summary = await runAutoVerify(
      { config, manifest: manifest(0), dryRun: false },
      deps(config, chain, { approved: false }),
    );
    expect(summary.action).toBe(2);
    expect(summary.stage.afterName).toBe("REJECTED");
    expect(chain.attests[0]?.action).toBe(2);
  });

  it("previews on a dry run without signing, submitting or uploading", async () => {
    const config = testConfig();
    const chain = fakeChain(config);
    const summary = await runAutoVerify(
      { config, manifest: manifest(), dryRun: true },
      deps(config, chain, { publish: false }),
    );
    expect(summary.outcome).toBe("preview");
    expect(summary.attestation?.signature).toBeUndefined();
    expect(chain.attests).toHaveLength(0);
    expect(chain.calls).not.toContain("submitEvidence");
  });

  it("refuses to attest a stage nobody opened", async () => {
    const config = testConfig();
    const chain = fakeChain(config, { state: STAGE.LOCKED });
    await expect(
      runAutoVerify({ config, manifest: manifest(), dryRun: false }, deps(config, chain)),
    ).rejects.toMatchObject({ code: "stage_not_open" });
  });

  it("refuses a resumed run that has no blob id to read", async () => {
    const config = testConfig();
    const chain = fakeChain(config, { state: STAGE.SUBMITTED });
    await expect(
      runAutoVerify({ config, manifest: manifest(), dryRun: false }, deps(config, chain)),
    ).rejects.toMatchObject({ code: "evidence_unavailable" });
  });
});

describe("manifest", () => {
  it("hashes the same tree the same way and changes when a file changes", () => {
    const dir = mkdtempSync(join(tmpdir(), "auto-verify-"));
    writeFileSync(join(dir, "a.txt"), "alpha");
    writeFileSync(join(dir, "b.txt"), "beta");
    const first = collectFiles(dir, ["."]);
    expect(first.map((file) => file.path)).toEqual(["a.txt", "b.txt"]);
    expect(first[0]?.sha256).toBe(createHash("sha256").update("alpha").digest("hex"));

    writeFileSync(join(dir, "b.txt"), "gamma");
    const second = collectFiles(dir, ["."]);
    expect(second[1]?.sha256).not.toBe(first[1]?.sha256);
  });

  it("reads vitest and forge reports into the metrics the rule uses", () => {
    const dir = mkdtempSync(join(tmpdir(), "auto-verify-reports-"));
    const vitestPath = join(dir, "vitest.json");
    writeFileSync(vitestPath, JSON.stringify({ numPassedTests: 53, numFailedTests: 0, numTotalTestSuites: 9 }));
    const forgePath = join(dir, "forge.json");
    writeFileSync(
      forgePath,
      JSON.stringify({
        "test/Registry.t.sol:Registry": { "testA()": { status: "Success" }, "testB()": { status: "Failure" } },
      }),
    );

    const vitest = parseVitestReport(vitestPath);
    const forge = parseForgeReport(forgePath);
    expect(vitest).toEqual({ passed: 53, failed: 0, files: 9 });
    expect(forge).toEqual({ passed: 1, failed: 1, files: 1 });

    const built = buildCiManifest({
      agreementId: AGREEMENT,
      milestoneId: 0,
      submittedBy: CONTRACTOR,
      commit: "f8a2a0b",
      submittedAt: "2026-12-10T08:00:00Z",
      files: collectFiles(dir, ["."]),
      tests: { passed: 54, failed: 1, files: 10 },
    });
    expect(built.metrics.testsPassing).toBe(54);
    expect(built.attachments?.every((entry) => entry.includes("sha256="))).toBe(true);
  });
});

describe("config", () => {
  it("rejects a verifier that is also the contractor", () => {
    expect(() =>
      parseConfig({
        agreement: { id: AGREEMENT, stage: 0, verifier: CONTRACTOR, contractor: CONTRACTOR },
        policy: { version: 1, hash: `0x${"00".repeat(32)}`, rule: RULE },
        seal: { packageId: "0x1", policyObjectId: "0x2", commitment: `0x${"cd".repeat(32)}` },
        retention: { termEpochs: 41, agreementEnd: 1_800_000_000 },
        network: { chainId: 5042002, registry: REGISTRY },
        evidence: { paths: ["backend/src"] },
      }),
    ).toThrow(/different addresses/);
  });

  it("pins the rule to its hash", () => {
    const config = testConfig();
    expect(() => assertPolicyDocumentMatches(config)).not.toThrow();
    config.policy.rule = { all: [{ field: "metrics.testsPassing", op: ">=", value: 99 }] };
    expect(() => assertPolicyDocumentMatches(config)).toThrow(/does not commit/);
  });
});
