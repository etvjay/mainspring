/**
 * The policy compiler and rubric settlement, end to end and fail-closed.
 *
 * Every test here is a refusal that must hold: an ungrounded clause, an ambiguous sentence, an
 * unverified webhook, a quote that is not in the evidence, a rubric edited after signing. A test
 * that passes because nothing was checked would be worse than no test, so each one asserts on the
 * specific reason, not just on `approved === false`.
 */
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
  type Rubric,
  type SourcedEnvelope,
  rubricHash,
  rubricPreimage,
  sourcedEnvelopeCommitment,
  sourcedEnvelopePreimage,
} from "@mainspring/shared";
import { describe, expect, it } from "vitest";
import { createApi } from "../src/api/server.js";
import { type PolicyCompiler, compileAgreement, splitSentences } from "../src/policy/compile.js";
import { DeterministicCompiler, type OpenAiCompatibleCompiler, parseProposal } from "../src/policy/compilers.js";
import { evaluateRubric, verifyCitation, verifySourcedEvent } from "../src/policy/evaluate.js";

const SECRET = "whsec_test_do_not_use";

const AGREEMENT = `The client releases the second payment when the tooling is released as tag v1.4.0 in etvjay/mainspring and the release workflow concludes green.
The handover notes must address the following risks: vendor lock-in, migration downtime, secret rotation.
The evidence must include handover.md.`;

/** A rubric clause set matching the agreement above, hand-written so the compiler is not the subject. */
function signedRubric(): Rubric {
  return {
    version: 1,
    clauses: [
      {
        id: "c1",
        source:
          "The client releases the second payment when the tooling is released as tag v1.4.0 in etvjay/mainspring and the release workflow concludes green.",
        kind: "sourced",
        threshold: 1,
        evidence: { fileTypes: [], eventTypes: ["release.published"] },
        check: {
          eventType: "release.published",
          sourceId: "github:etvjay/mainspring",
          assert: [
            { path: "repository", op: "==", value: "etvjay/mainspring" },
            { path: "tag", op: "includes", value: "v1.4.0" },
            { path: "workflowConclusion", op: "==", value: "success" },
          ],
        },
      },
      {
        id: "c2",
        source:
          "The handover notes must address the following risks: vendor lock-in, migration downtime, secret rotation.",
        kind: "judgement",
        threshold: 3,
        evidence: { fileTypes: ["md"], eventTypes: [] },
        check: {
          question: "Do the handover notes address each named risk with a quote?",
          bar: "One verbatim quote from the notes per named risk.",
          risks: ["vendor lock-in", "migration downtime", "secret rotation"],
        },
      },
    ],
  };
}

/**
 * A signed webhook, exactly as a producer would send it. This is the whole point of the sourced
 * clause's test: no GitHub account, no network — an HMAC the verifier can recompute.
 */
function signedRelease(
  options: { tag?: string; conclusion?: string; repository?: string; secret?: string; tamper?: boolean } = {},
): SourcedEnvelope {
  const body = {
    version: 1 as const,
    sourceKind: "webhook" as const,
    sourceId: "github:etvjay/mainspring",
    eventType: "release.published",
    occurredAt: "2026-12-10T10:00:00.000Z",
    claims: {
      repository: options.repository ?? "etvjay/mainspring",
      tag: options.tag ?? "v1.4.0",
      workflowConclusion: options.conclusion ?? "success",
    },
  };
  const commitment = sourcedEnvelopeCommitment(body);
  const signature = createHmac("sha256", options.secret ?? SECRET)
    .update(sourcedEnvelopePreimage(body), "utf8")
    .digest("hex");
  const envelope: SourcedEnvelope = { ...body, eventCommitment: commitment, sourceProof: `hmac-sha256:${signature}` };
  // A tampered delivery: the signature is valid for the original claims, the claims are not original.
  return options.tamper ? { ...envelope, claims: { ...envelope.claims, tag: "v9.9.9" } } : envelope;
}

function manifest(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    agreementId: `0x${"1".repeat(64)}`,
    milestoneId: 1,
    submittedBy: "0xabc",
    submittedAt: "2026-12-10T11:00:00.000Z",
    deliverables: ["vendor lock-in: the exit plan is a dump/restore into any Postgres 16 instance."],
    metrics: {},
    attachments: ["handover.md"],
    citations: [
      {
        risk: "vendor lock-in",
        quote: "vendor lock-in: the exit plan is a dump/restore into any Postgres 16 instance.",
        location: "deliverables[0]",
      },
    ],
    sourcedEvents: [signedRelease()],
    ...overrides,
  };
}

const BASE = {
  rubric: signedRubric(),
  secrets: { "github:etvjay/mainspring": SECRET },
  model: "deterministic-stub/1",
  agreementId: `0x${"1".repeat(64)}` as const,
  milestoneId: 1,
  evaluatedAt: "2026-12-10T11:05:00.000Z",
};

// --------------------------------------------------------------------------------------------
// compiler
// --------------------------------------------------------------------------------------------

describe("compileAgreement", () => {
  it("compiles the worked two-clause agreement, with provenance and a registry hash", async () => {
    const result = await compileAgreement({ agreement: AGREEMENT }, new DeterministicCompiler());
    expect(result.status).toBe("compiled");
    expect(result.rubric).not.toBeNull();
    expect(result.policyHash).toBe(rubricHash(result.rubric as Rubric));
    expect(result.rubricPreimage).toBe(rubricPreimage(result.rubric as Rubric));
    expect(result.clauses.map((clause) => clause.kind)).toEqual(["sourced", "judgement", "mechanical"]);

    // Provenance is the exact sentence, and its offset points at that sentence in the agreement.
    for (const entry of result.provenance) {
      expect(AGREEMENT).toContain(entry.source);
      expect(AGREEMENT.slice(entry.offset).startsWith(entry.source)).toBe(true);
    }
    // The compiled clauses settle what the hand-written fixture settles: same producer, same tag,
    // same workflow assertion, same risks. Wording inside the check is the compiler's own.
    const compiled = result.rubric as Rubric;
    expect(compiled.clauses[0]).toEqual(signedRubric().clauses[0]);
    const judgement = compiled.clauses[1] as Extract<Rubric["clauses"][number], { kind: "judgement" }>;
    expect(judgement.check.risks).toEqual(["vendor lock-in", "migration downtime", "secret rotation"]);
    expect(judgement.threshold).toBe(3);
    // And the hash is stable: compiling again gives the same commitment the parties would sign.
    const again = await compileAgreement({ agreement: AGREEMENT }, new DeterministicCompiler());
    expect(again.policyHash).toBe(result.policyHash);
  });

  it("refuses a clause it cannot ground in a sentence of the agreement", async () => {
    const hallucinating: PolicyCompiler = {
      id: "hallucinating-test-compiler",
      propose: async () => ({
        clauses: [
          {
            source: "The payee must deliver a working time machine by Friday.",
            kind: "mechanical",
            check: { predicate: { path: "metrics.timeMachines", op: ">=", value: 1 } },
          },
        ],
        clarify: [],
      }),
    };
    const result = await compileAgreement({ agreement: AGREEMENT }, hallucinating);
    expect(result.status).toBe("refused");
    expect(result.rubric).toBeNull();
    expect(result.policyHash).toBeNull();
    expect(result.refused[0]?.reason).toMatch(/not a sentence of the agreement/);
  });

  it("asks a clarifying question instead of guessing at ambiguous prose", async () => {
    const ambiguous = "The contractor delivers a satisfactory handover at a reasonable time.";
    const result = await compileAgreement({ agreement: ambiguous }, new DeterministicCompiler());
    expect(result.status).toBe("needs_clarification");
    // No rubric is emitted: a guess here would become an enforceable obligation.
    expect(result.rubric).toBeNull();
    expect(result.policyHash).toBeNull();
    expect(result.clarify.length).toBeGreaterThan(0);
    expect(result.clarify[0]?.question).toMatch(/not something a machine can check/);
    expect(result.clarify[0]?.sentence).toBe(ambiguous.trim());
  });

  it("refuses the whole rubric when one clause is ungrounded, rather than dropping the clause", async () => {
    const partlyWrong: PolicyCompiler = {
      id: "partly-wrong-test-compiler",
      propose: async () => ({
        clauses: [
          {
            source: "The evidence must include handover.md.",
            kind: "mechanical",
            check: { predicate: { path: "attachments", op: "includes", value: "handover.md" } },
          },
          {
            source: "The payee also waives all liability.",
            kind: "acceptance",
            check: { by: "client" },
          },
        ],
        clarify: [],
      }),
    };
    const result = await compileAgreement({ agreement: AGREEMENT }, partlyWrong);
    expect(result.status).toBe("refused");
    expect(result.rubric).toBeNull();
    expect(result.clauses).toHaveLength(1);
    expect(result.refused.map((entry) => entry.reason).join(" ")).toMatch(/not a sentence/);
  });

  it("refuses a clause whose kind does not match its check", async () => {
    const muddled: PolicyCompiler = {
      id: "muddled-test-compiler",
      propose: async () => ({
        clauses: [{ source: "The evidence must include handover.md.", kind: "judgement", check: { by: "client" } }],
        clarify: [],
      }),
    };
    const result = await compileAgreement({ agreement: AGREEMENT }, muddled);
    expect(result.status).toBe("refused");
    expect(result.refused[0]?.reason).toMatch(/needs a question/);
  });

  it("reports sentences no clause covers, without refusing the rubric", async () => {
    const result = await compileAgreement(
      { agreement: "The evidence must include handover.md.\nTitle: Tooling handover." },
      new DeterministicCompiler(),
    );
    expect(result.status).toBe("compiled");
    expect(result.uncovered).toContain("Title: Tooling handover.");
  });

  it("splits sentences without breaking on a decimal number", () => {
    const sentences = splitSentences("Coverage must reach 90.5 percent. Then ship.");
    expect(sentences.map((sentence) => sentence.text)).toEqual(["Coverage must reach 90.5 percent.", "Then ship."]);
  });

  it("parses a model reply's JSON, and gives up quietly on prose", () => {
    const proposal = parseProposal('here you go:\n{"clauses":[{"source":"x","kind":"acceptance"}],"clarify":[]}');
    expect(proposal.clauses).toHaveLength(1);
    expect(parseProposal("I cannot help with that").clauses).toHaveLength(0);
  });

  it("passes a model's ungrounded output through the same gate", async () => {
    const fakeModel = {
      id: "model:test",
      propose: async () =>
        parseProposal(
          JSON.stringify({
            clauses: [{ source: "A sentence nobody wrote.", kind: "acceptance", check: { by: "client" } }],
            clarify: [],
          }),
        ),
    } as unknown as OpenAiCompatibleCompiler;
    const result = await compileAgreement({ agreement: AGREEMENT }, fakeModel);
    expect(result.status).toBe("refused");
    expect(result.compiler).toBe("model:test");
  });
});

// --------------------------------------------------------------------------------------------
// settlement
// --------------------------------------------------------------------------------------------

describe("evaluateRubric", () => {
  it("passes when the sourced event verifies and every risk has a verbatim quote", () => {
    const result = evaluateRubric({
      ...BASE,
      evidence: {
        manifest: manifest({
          deliverables: [
            "vendor lock-in: the exit plan is a dump/restore into any Postgres 16 instance.",
            "migration downtime: the cutover is a blue/green swap with a five minute freeze.",
            "secret rotation: every credential is rotated on a 30 day schedule.",
          ],
          citations: [
            {
              risk: "vendor lock-in",
              quote: "vendor lock-in: the exit plan is a dump/restore into any Postgres 16 instance.",
              location: "deliverables[0]",
            },
            {
              risk: "migration downtime",
              quote: "migration downtime: the cutover is a blue/green swap with a five minute freeze.",
              location: "deliverables[1]",
            },
            {
              risk: "secret rotation",
              quote: "secret rotation: every credential is rotated on a 30 day schedule.",
              location: "deliverables[2]",
            },
          ],
        }),
      },
    });
    expect(result.clauses.map((clause) => clause.verdict)).toEqual(["PASS", "PASS"]);
    expect(result.approved).toBe(true);
    // Every judgement citation names where in the evidence it was found.
    const judgement = result.clauses[1]!;
    expect(judgement.citations).toHaveLength(3);
    for (const citation of judgement.citations!) expect(citation.location).toMatch(/^deliverables\[\d\]#\d+-\d+$/);
    expect(result.document.model).toBe("deterministic-stub/1");
    expect(result.document.rubricHash).toBe(rubricHash(signedRubric()));
  });

  it("fails a judgement clause when a named risk has no quote", () => {
    const result = evaluateRubric({
      ...BASE,
      evidence: {
        manifest: manifest({
          citations: [
            {
              risk: "vendor lock-in",
              quote: "vendor lock-in: the exit plan is a dump/restore into any Postgres 16 instance.",
              location: "deliverables[0]",
            },
          ],
        }),
      },
    });
    const judgement = result.clauses[1]!;
    expect(judgement.verdict).toBe("FAIL");
    expect(judgement.unaddressedRisks).toEqual(["migration downtime", "secret rotation"]);
    expect(judgement.met).toBe(1);
    expect(result.approved).toBe(false);
  });

  it("fails a citation whose quote is not literally in the evidence", () => {
    // The declaration is well-formed and names a real location, but the words are not there.
    const result = evaluateRubric({
      ...BASE,
      evidence: {
        manifest: manifest({
          citations: [
            {
              risk: "vendor lock-in",
              quote: "vendor lock-in: we have no exit plan at all.",
              location: "deliverables[0]",
            },
          ],
        }),
      },
    });
    expect(result.clauses[1]!.verdict).toBe("FAIL");
    expect(result.clauses[1]!.reason).toMatch(/no verifiable quote/);
    expect(verifyCitation({ risk: "x", quote: "not present", location: "deliverables[0]" }, manifest())).toBeNull();
    expect(verifyCitation({ risk: "x", quote: "anything", location: "nowhere" }, manifest())).toBeNull();
  });

  it("fails a sourced clause closed when the webhook proof does not verify", () => {
    const wrongKey = evaluateRubric({
      ...BASE,
      evidence: { manifest: manifest({ sourcedEvents: [signedRelease({ secret: "a different secret" })] }) },
    });
    expect(wrongKey.clauses[0]!.verdict).toBe("FAIL");
    expect(wrongKey.clauses[0]!.reason).toMatch(/fail closed|did not verify/);
    expect(wrongKey.approved).toBe(false);

    const tampered = evaluateRubric({
      ...BASE,
      evidence: { manifest: manifest({ sourcedEvents: [signedRelease({ tamper: true })] }) },
    });
    expect(tampered.clauses[0]!.verdict).toBe("FAIL");
    expect(tampered.clauses[0]!.reason).toMatch(/did not verify/);
  });

  it("fails a sourced clause when the claimed tag is not the released tag", () => {
    const wrongTag = evaluateRubric({
      ...BASE,
      evidence: { manifest: manifest({ sourcedEvents: [signedRelease({ tag: "v1.3.9" })] }) },
    });
    expect(wrongTag.clauses[0]!.verdict).toBe("FAIL");
    expect(wrongTag.clauses[0]!.reason).toMatch(/tag includes v1\.4\.0 failed/);
  });

  it("fails a sourced clause when the producer has no trust anchor", () => {
    const result = evaluateRubric({ ...BASE, secrets: {}, evidence: { manifest: manifest() } });
    expect(result.clauses[0]!.verdict).toBe("FAIL");
    expect(result.clauses[0]!.reason).toMatch(/no trust anchor/);
  });

  it("fails an event from the wrong producer, even with a valid signature", () => {
    const impostor = evaluateRubric({
      ...BASE,
      evidence: {
        manifest: manifest({
          sourcedEvents: [signedRelease({ repository: "attacker/fork" })],
        }),
      },
    });
    expect(impostor.clauses[0]!.verdict).toBe("FAIL");
  });

  it("fails when required evidence is missing", () => {
    const result = evaluateRubric({ ...BASE, evidence: { manifest: manifest({ attachments: [] }) } });
    expect(result.clauses[1]!.verdict).toBe("FAIL");
    expect(result.clauses[1]!.reason).toMatch(/missing required file type\(s\): md/);
  });

  it("refuses a rubric edited after signing, before evaluating any clause", () => {
    const edited = signedRubric();
    (edited.clauses[1] as { check: { risks: string[] } }).check.risks = ["vendor lock-in"];
    (edited.clauses[1] as { threshold: number }).threshold = 1;
    // The chain holds the commitment to the rubric the parties signed; the verifier holds the edit.
    const onChain = rubricHash(signedRubric());
    expect(() =>
      evaluateRubric({ ...BASE, rubric: edited, expectedPolicyHash: onChain, evidence: { manifest: manifest() } }),
    ).toThrow(/does not match the signed policy hash/);
    const mismatch = (() => {
      try {
        evaluateRubric({ ...BASE, rubric: edited, expectedPolicyHash: onChain, evidence: { manifest: manifest() } });
      } catch (error) {
        return error as Error & { status?: number };
      }
      return null;
    })();
    expect(mismatch?.status).toBe(422);
  });

  it("is deterministic: the same inputs produce byte-identical verdicts", () => {
    const input = { ...BASE, evidence: { manifest: manifest() } };
    const first = evaluateRubric(structuredClone(input));
    const second = evaluateRubric(structuredClone(input));
    expect(second.clauses).toEqual(first.clauses);
    // assigned at the same injected instant, the documents hash identically
    expect(second.document).toEqual(first.document);
  });
});

describe("verifySourcedEvent", () => {
  it("accepts a correctly signed event and reports why a broken one failed", () => {
    expect(verifySourcedEvent(signedRelease(), { "github:etvjay/mainspring": SECRET })).toMatchObject({ ok: true });

    const unknown = verifySourcedEvent(signedRelease(), {});
    expect(unknown).toMatchObject({ ok: false });
    expect((unknown as { reason: string }).reason).toMatch(/no trust anchor/);

    const tampered = verifySourcedEvent(signedRelease({ tamper: true }), { "github:etvjay/mainspring": SECRET });
    expect((tampered as { reason: string }).reason).toMatch(/does not match its own commitment/);
  });
});

// --------------------------------------------------------------------------------------------
// the route, over real HTTP, driving the real compiler
// --------------------------------------------------------------------------------------------

describe("POST /api/policies/compile", () => {
  /** The route with a handler that runs `compileAgreement` exactly as the service does. */
  async function withServer<T>(run: (base: string) => Promise<T>): Promise<T> {
    const handlers = {
      registry: `0x${"00".repeat(20)}` as const,
      compilePolicy: async (body: Record<string, unknown>) => {
        const result = await compileAgreement(
          {
            agreement: String(body.agreement ?? ""),
            attachments: Array.isArray(body.attachments) ? (body.attachments as never) : [],
          },
          new DeterministicCompiler(),
        );
        return result;
      },
      createAgreement: async () => ({}),
      draftAgreement: async () => ({}),
      uploadEvidence: async () => ({}),
      submitEvidence: async () => ({}),
      commitEvidence: async () => ({}),
      evaluate: async () => ({}),
      walrusClock: async () => ({}),
      demoActors: () => ({ payer: "0x1", payee: "0x2", verifier: "0x3", walrusWriter: "0x4", registry: "0x5" }),
      listAgreements: () => ({}),
      getAgreement: () => ({}),
      events: async () => ({}),
      receipts: () => ({}),
      getReceipt: () => ({}),
    };
    const api = createApi(handlers as never, null, 0, { apiTokens: { party: "p" } });
    const server = api.server.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      return await run(base);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }

  it("returns a rubric whose policy hash is the one the parties would register", async () => {
    const body = await withServer(async (base) => {
      const res = await fetch(`${base}/api/policies/compile`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-token": "p" },
        body: JSON.stringify({ agreement: AGREEMENT }),
      });
      expect(res.status).toBe(200);
      return (await res.json()) as Record<string, unknown>;
    });
    expect(body.status).toBe("compiled");
    // The committed hash is the hash of the rubric the caller got back, not of anything else.
    expect(body.policyHash).toBe(rubricHash(body.rubric as Rubric));
    expect(Array.isArray(body.provenance)).toBe(true);
  });

  it("returns clarify items, and no hash, for prose it cannot compile without guessing", async () => {
    const body = await withServer(async (base) => {
      const res = await fetch(`${base}/api/policies/compile`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-token": "p" },
        body: JSON.stringify({ agreement: "The handover must be satisfactory and reasonably timely." }),
      });
      return (await res.json()) as Record<string, unknown>;
    });
    expect(body.status).toBe("needs_clarification");
    expect(body.policyHash).toBeNull();
    expect((body.clarify as unknown[]).length).toBeGreaterThan(0);
  });
});
