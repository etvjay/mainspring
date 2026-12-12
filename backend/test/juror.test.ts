/**
 * The juror's contract with the people whose money it grades.
 *
 * Every test here is an invariant, not a prose match: a decision maps to exactly one release, a
 * verdict without a verifiable citation is refused rather than guessed, a malformed reply is not
 * repaired into a verdict, and the payload is a pure function of the inputs. The model is always a
 * scripted stand-in, so a green run says nothing about the network and everything about the gate.
 */
import type { AddressInfo } from "node:net";
import { ACTION, type Hex, eip712Domain } from "@mainspring/shared";
import { hashTypedData, keccak256, toBytes, toHex } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApi } from "../src/api/server.js";
import {
  type AdjudicateInput,
  GRADED_ATTESTATION_TYPEHASH,
  GRADED_ATTESTATION_TYPES,
  GRADED_ATTESTATION_TYPE_STRING,
  type JurorMessage,
  type JurorModel,
  type JurorVerdict,
  PROMPT_VERSION,
  VERDICT_CONTENT_DOMAIN,
  actionFor,
  adjudicate,
  appealModel,
  baseTypedData,
  describeJuror,
  gradedAttestation,
  gradedTypedData,
  jurorSettings,
  parseDraft,
  requireJuror,
  userPrompt,
} from "../src/juror/index.js";
import { OpenAiCompatibleJuror } from "../src/juror/model.js";

const REGISTRY = "0x00000000000000000000000000000000000000aa" as const;
const AGREEMENT_ID = `0x${"ab".repeat(32)}` as Hex;
const EVIDENCE_HASH = `0x${"cd".repeat(32)}` as Hex;
const POLICY_HASH = `0x${"ef".repeat(32)}` as Hex;
const NOW = () => new Date("2026-12-12T06:00:00.000Z");

const CLAUSE = "The payee delivers at least 20 tubers of normal marketable size to the buyer's stall.";
const EVIDENCE_TEXT =
  "Delivery note, 12 December: 14 tubers received at the stall. Four were graded undersized by the buyer and set aside. The note records 10 tubers accepted as normal marketable size.";

function input(overrides: Partial<AdjudicateInput> = {}): AdjudicateInput {
  return {
    clause: CLAUSE,
    gradingScale: "Release in proportion to the tubers of normal size actually delivered.",
    evidence: [{ ref: "attachment:delivery.txt", text: EVIDENCE_TEXT, mime: "text/plain" }],
    ...overrides,
  };
}

function reply(fields: Record<string, unknown>): string {
  return JSON.stringify({
    citations: [{ evidenceRef: "attachment:delivery.txt", excerpt: "10 tubers accepted as normal marketable size" }],
    confidence: 0.8,
    rationale: "Ten of the twenty required tubers were accepted at normal marketable size.",
    ...fields,
  });
}

/** A model that answers from a script and keeps every exchange it was shown. */
function scripted(replies: string[], id = "model:test-juror"): JurorModel & { seen: JurorMessage[][] } {
  const seen: JurorMessage[][] = [];
  return {
    id,
    seen,
    async complete(messages) {
      seen.push(messages.map((message) => ({ ...message })));
      const next = replies[Math.min(seen.length - 1, replies.length - 1)];
      if (next === undefined) throw new Error("the script ran out of replies");
      return { text: next, servedModel: "test-juror-2026-12-01" };
    },
  };
}

function failingModel(message: string): JurorModel {
  return {
    id: "model:down",
    complete: async () => {
      throw new Error(message);
    },
  };
}

const attestationDeps = {
  eventId: `0x${"11".repeat(32)}` as Hex,
  agreementId: AGREEMENT_ID,
  milestoneId: 2,
  evidenceHash: EVIDENCE_HASH,
  policyHash: POLICY_HASH,
  policyVersion: 1,
  actionSequence: 7n,
  deadline: 1_800_000_000n,
};

describe("decision → release", () => {
  it.each([
    ["release_full", 10_000, ACTION.APPROVE],
    ["release_partial", 4_100, ACTION.APPROVE],
    ["reject", 0, ACTION.REJECT],
  ] as const)("%s maps to %d bps and action %d", async (decision, releaseBps, action) => {
    const model = scripted([reply({ decision, releaseBps })]);
    const result = await adjudicate(input(), { model, now: NOW });
    expect(result.verdict.decision).toBe(decision);
    expect(result.verdict.releaseBps).toBe(releaseBps);
    expect(result.grounding.status).toBe("grounded");

    const payload = gradedAttestation({
      ...attestationDeps,
      verdict: result.verdict,
      verdictHash: result.content.hash,
    });
    expect(payload.releaseBps).toBe(releaseBps);
    expect(payload.action).toBe(action);
    // The graded struct is what a graded registry verifies; the frozen struct carries the base fields.
    expect(actionFor(decision)).toBe(action);
  });

  it("builds the same payload and the same content hash from the same inputs", async () => {
    const run = async () => {
      const model = scripted([reply({ decision: "release_partial", releaseBps: 5_000 })]);
      const result = await adjudicate(input(), { model, now: NOW });
      const payload = gradedAttestation({
        ...attestationDeps,
        verdict: result.verdict,
        verdictHash: result.content.hash,
      });
      const domain = eip712Domain(REGISTRY);
      return {
        payload,
        hash: result.content.hash,
        json: result.content.json,
        gradedDigest: gradedTypedData(domain, payload).digest,
        baseDigest: baseTypedData(domain, payload).digest,
      };
    };
    const first = await run();
    const second = await run();
    expect(second.payload).toEqual(first.payload);
    expect(second.hash).toBe(first.hash);
    expect(second.json).toBe(first.json);
    expect(second.gradedDigest).toBe(first.gradedDigest);
    expect(second.baseDigest).toBe(first.baseDigest);
    // The digest is recomputable from the returned message, so a reader does not trust this service.
    const domain = eip712Domain(REGISTRY);
    expect(
      hashTypedData({
        domain,
        types: GRADED_ATTESTATION_TYPES,
        primaryType: "GradedEventAttestation",
        message: first.payload,
      } as never),
    ).toBe(first.gradedDigest);
    expect(keccak256(toBytes(first.json))).toBe(first.hash);
  });

  it("commits the verdict and its grounding in the content artifact", async () => {
    const model = scripted([reply({ decision: "release_full", releaseBps: 10_000 })]);
    const result = await adjudicate(input(), { model, now: NOW });
    const content = JSON.parse(result.content.json) as Record<string, unknown>;
    expect(content.domain).toBe(VERDICT_CONTENT_DOMAIN);
    expect(content.promptVersion).toBe(PROMPT_VERSION);
    expect((content.verdict as JurorVerdict).releaseBps).toBe(10_000);
    expect((content.input as { clause: string }).clause).toBe(CLAUSE);
    expect(result.verdict.adjudicatedAt).toBe(NOW().toISOString());
    expect(result.verdict.promptVersion).toBe(PROMPT_VERSION);
  });

  it("keeps the graded type string a contract can hash, with releaseBps inside the signed struct", () => {
    expect(GRADED_ATTESTATION_TYPEHASH).toBe(keccak256(toBytes(GRADED_ATTESTATION_TYPE_STRING)));
    expect(GRADED_ATTESTATION_TYPE_STRING).toContain("releaseBps");
    expect(GRADED_ATTESTATION_TYPE_STRING).toContain("verdictHash");
  });
});

describe("grounding invariants", () => {
  it("refuses a decision with no citation and returns reject at 0 bps", async () => {
    const model = scripted([reply({ decision: "release_partial", releaseBps: 5_000, citations: [] })]);
    const result = await adjudicate(input(), { model, now: NOW, maxExchanges: 1 });
    expect(result.grounding.status).toBe("insufficient_evidence");
    expect(result.verdict.decision).toBe("reject");
    expect(result.verdict.releaseBps).toBe(0);
    expect(result.verdict.citations).toEqual([]);
    expect(result.grounding.problems.join(" ")).toMatch(/cite at least one verifiable evidence excerpt/);
  });

  it("refuses an excerpt that is not in the cited evidence text", async () => {
    const model = scripted([
      reply({
        decision: "release_full",
        releaseBps: 10_000,
        citations: [{ evidenceRef: "attachment:delivery.txt", excerpt: "twenty tubers accepted as normal" }],
      }),
    ]);
    const result = await adjudicate(input(), { model, now: NOW, maxExchanges: 1 });
    expect(result.verdict.decision).toBe("reject");
    expect(result.grounding.problems.join(" ")).toMatch(/not present/);
  });

  it("refuses a citation of evidence the juror was never given", async () => {
    const model = scripted([
      reply({
        decision: "release_full",
        releaseBps: 10_000,
        citations: [{ evidenceRef: "attachment:invented.pdf", excerpt: "twenty tubers accepted" }],
      }),
    ]);
    const result = await adjudicate(input(), { model, now: NOW, maxExchanges: 1 });
    expect(result.verdict.decision).toBe("reject");
    expect(result.grounding.problems.join(" ")).toMatch(/which is not evidence you were given/);
  });

  it("does not let a URL-only item ground a verdict", async () => {
    const model = scripted([
      reply({
        decision: "release_full",
        releaseBps: 10_000,
        citations: [{ evidenceRef: "url:https://example.test/note", excerpt: "twenty tubers accepted" }],
      }),
    ]);
    const result = await adjudicate(
      input({ evidence: [{ ref: "url:https://example.test/note", url: "https://example.test/note" }] }),
      { model, now: NOW, maxExchanges: 1 },
    );
    expect(result.verdict.decision).toBe("reject");
    expect(result.grounding.problems.join(" ")).toMatch(/no text to verify/);
  });

  it("drops a bad citation but keeps a verdict that still has one verified citation", async () => {
    const model = scripted([
      reply({
        decision: "release_partial",
        releaseBps: 5_000,
        citations: [
          { evidenceRef: "attachment:delivery.txt", excerpt: "10 tubers accepted as normal marketable size" },
          { evidenceRef: "attachment:delivery.txt", excerpt: "all twenty delivered on time" },
        ],
      }),
    ]);
    const result = await adjudicate(input(), { model, now: NOW, maxExchanges: 1 });
    expect(result.grounding.status).toBe("grounded");
    expect(result.verdict.citations).toHaveLength(1);
    expect(result.grounding.problems.join(" ")).toMatch(/not present/);
  });

  it("accepts a rejection the evidence *does* support (insufficient evidence is a verdict)", async () => {
    const model = scripted([
      reply({
        decision: "reject",
        releaseBps: 0,
        rationale: "insufficient evidence: the note records no tubers of normal marketable size beyond ten.",
      }),
    ]);
    const result = await adjudicate(input(), { model, now: NOW });
    expect(result.verdict.decision).toBe("reject");
    expect(result.verdict.releaseBps).toBe(0);
    expect(result.grounding.status).toBe("grounded");
    expect(result.verdict.citations).toHaveLength(1);
  });
});

describe("schema and arithmetic gate", () => {
  it("refuses an unknown field and spends one repair attempt before accepting the corrected reply", async () => {
    const model = scripted([
      JSON.stringify({
        decision: "release_partial",
        releaseBps: 5_000,
        rationale: "half",
        citations: [
          { evidenceRef: "attachment:delivery.txt", excerpt: "10 tubers accepted as normal marketable size" },
        ],
        confidence: 0.6,
        model: "self-reported-model",
      }),
      reply({ decision: "release_partial", releaseBps: 5_000 }),
    ]);
    const result = await adjudicate(input(), { model, now: NOW });
    expect(model.seen).toHaveLength(2);
    expect(model.seen[1]?.at(-1)?.content).toMatch(/failed validation/);
    expect(result.grounding.status).toBe("grounded");
    expect(result.verdict.model).toBe("model:test-juror");
    expect(result.verdict.modelVersion).toBe("test-juror-2026-12-01");
  });

  it.each([
    [{ release_full: 9_500 }, "release_full requires releaseBps 10000"],
    [{ reject: 1 }, "reject requires releaseBps 0"],
    [{ release_partial: 0 }, "release_partial requires releaseBps between 1 and 9999"],
  ] as const)("refuses a decision that contradicts its own number (%o)", async (pair, reason) => {
    const [decision, releaseBps] = Object.entries(pair)[0] as [string, number];
    const model = scripted([reply({ decision, releaseBps })]);
    const result = await adjudicate(input(), { model, now: NOW, maxExchanges: 1 });
    expect(result.grounding.status).toBe("insufficient_evidence");
    expect(result.grounding.problems.join(" ")).toContain(reason);
    expect(result.verdict.releaseBps).toBe(0);
  });

  it("refuses a confidence outside 0..1 and non-JSON replies", () => {
    const draft = parseDraft(
      JSON.stringify({
        decision: "release_full",
        releaseBps: 10_000,
        rationale: "ok",
        citations: [],
        confidence: 1.4,
      }),
    );
    expect(draft.problems).toEqual([]);
    expect(parseDraft("not json").problems).toEqual(["the reply was not valid JSON"]);
  });

  it("refuses a non-JSON reply after the exchange budget and reports the reason", async () => {
    const model = scripted(["I think it should be about half."]);
    const result = await adjudicate(input(), { model, now: NOW, maxExchanges: 2 });
    expect(model.seen).toHaveLength(2);
    expect(result.verdict.decision).toBe("reject");
    expect(result.grounding.attempts).toBe(2);
    expect(result.grounding.problems).toContain("the reply was not valid JSON");
  });

  it("requires a clause and unique evidence refs", async () => {
    await expect(adjudicate({ clause: "   ", evidence: [] }, { model: scripted([reply({})]) })).rejects.toThrow(
      /clause is required/,
    );
    await expect(
      adjudicate(
        input({
          evidence: [
            { ref: "a", text: "x" },
            { ref: "a", text: "y" },
          ],
        }),
        { model: scripted([reply({})]) },
      ),
    ).rejects.toThrow(/appears twice/);
  });
});

describe("model configuration", () => {
  it("refuses with a clear error when no juror model is configured", () => {
    expect(jurorSettings({})).toBeNull();
    expect(describeJuror({}).configured).toBe(false);
    try {
      requireJuror({});
      throw new Error("expected requireJuror to refuse");
    } catch (error) {
      const status = (error as { status?: number }).status;
      expect(status).toBe(503);
      expect((error as Error).message).toMatch(/no juror model configured/);
      expect((error as Error).message).toMatch(/JUROR_API_KEY/);
    }
  });

  it("prefers JUROR_* over the policy compiler settings and names the appeal model", () => {
    const settings = jurorSettings({
      POLICY_COMPILER_API_KEY: "k",
      POLICY_COMPILER_MODEL: "base-model",
      JUROR_MODEL: "juror-model",
      JUROR_APPEAL_MODEL: "appeal-model",
    });
    expect(settings).toMatchObject({ model: "juror-model", appealModel: "appeal-model" });
    expect(describeJuror({ POLICY_COMPILER_API_KEY: "k", POLICY_COMPILER_MODEL: "base-model" })).toMatchObject({
      configured: true,
      model: "base-model",
      promptVersion: PROMPT_VERSION,
    });
    expect(() => appealModel({})).toThrow(/no juror model configured/);
  });

  it("sends a pinned temperature and JSON-only request, and records the served model", async () => {
    let seen: Record<string, unknown> = {};
    const juror = new OpenAiCompatibleJuror({
      baseUrl: "https://llm.test/v1",
      apiKey: "secret-key",
      model: "juror-model",
      fetchImpl: (async (_url: string, init: RequestInit) => {
        seen = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({ model: "juror-model-2026-12", choices: [{ message: { content: "{}" } }] }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        );
      }) as unknown as typeof fetch,
    });
    const result = await juror.complete([{ role: "user", content: "hi" }]);
    expect(seen.temperature).toBe(0);
    expect(seen.response_format).toEqual({ type: "json_object" });
    expect(seen.model).toBe("juror-model");
    expect(JSON.stringify(seen)).not.toContain("secret-key");
    expect(result.servedModel).toBe("juror-model-2026-12");
  });

  it("names the model when the endpoint 404s", async () => {
    const juror = new OpenAiCompatibleJuror({
      baseUrl: "https://llm.test/v1",
      apiKey: "k",
      model: "missing-model",
      fetchImpl: (async () => new Response("nope", { status: 404 })) as unknown as typeof fetch,
    });
    await expect(juror.complete([{ role: "user", content: "hi" }])).rejects.toThrow(/JUROR_MODEL/);
  });

  it("treats a model outage as an error, never as a reject", async () => {
    await expect(adjudicate(input(), { model: failingModel("socket hang up"), now: NOW })).rejects.toMatchObject({
      status: 502,
    });
  });
});

describe("prompt", () => {
  it("quotes the clause and every evidence ref in the user turn", () => {
    const prompt = userPrompt(input());
    expect(prompt).toContain(`"""\n${CLAUSE}\n"""`);
    expect(prompt).toContain("--- ref: attachment:delivery.txt");
    expect(prompt).toContain(EVIDENCE_TEXT);
    expect(prompt).toContain("Release in proportion");
  });

  it("adds the strict second-pass instruction only for an appeal", async () => {
    const plain = scripted([reply({ decision: "reject", releaseBps: 0 })], "model:a");
    await adjudicate(input(), { model: plain, now: NOW });
    expect(plain.seen[0]?.[0]?.content).not.toMatch(/Second pass/);

    const strict = scripted([reply({ decision: "reject", releaseBps: 0 })], "model:b");
    await adjudicate(input(), { model: strict, now: NOW, strict: true });
    expect(strict.seen[0]?.[0]?.content).toMatch(/Second pass/);
  });
});

describe("route", () => {
  const VERIFIER = "verifier-token-juror";
  const PARTY = "party-token-juror";
  let base: string;
  let server: ReturnType<ReturnType<typeof createApi>["server"]["listen"]>;
  const calls: Array<{ params: unknown; body: unknown; options: unknown }> = [];

  const handlers = {
    registry: REGISTRY,
    juror: () => describeJuror({}),
    adjudicate: async (params: unknown, body: unknown, options: unknown) => {
      calls.push({ params, body, options });
      return { verdict: { decision: "release_partial", releaseBps: 5_000 }, attestationPayload: {}, typedData: {} };
    },
    createAgreement: async () => ({}),
    draftAgreement: async () => ({}),
    uploadEvidence: async () => ({}),
    commitEvidence: async () => ({}),
    submitEvidence: async () => ({}),
    evaluate: async () => ({}),
    compilePolicy: async () => ({}),
    walrusClock: async () => ({}),
    demoActors: () => ({ payer: "0x1", payee: "0x2", verifier: "0x3", walrusWriter: "0x4", registry: "0x5" }),
    listAgreements: () => ({}),
    getAgreement: () => ({}),
    receipts: () => ({}),
    getReceipt: () => ({}),
  };

  beforeAll(async () => {
    const api = createApi(handlers as never, null, 0, { apiTokens: { party: PARTY, verifier: VERIFIER } });
    server = api.server.listen(0);
    await new Promise<void>((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("requires the verifier token: a party token cannot adjudicate", async () => {
    const res = await fetch(`${base}/api/agreements/${AGREEMENT_ID}/milestones/2/adjudicate`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-token": PARTY },
      body: JSON.stringify({ clause: CLAUSE, evidence: [{ ref: "manifest" }] }),
    });
    expect(res.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it("reports the juror's configuration on /health without a key", async () => {
    const res = await fetch(`${base}/health`);
    const body = (await res.json()) as { juror: { configured: boolean; model: string | null; promptVersion: string } };
    expect(res.status).toBe(200);
    expect(body.juror).toEqual({ configured: false, model: null, promptVersion: PROMPT_VERSION, appealModel: null });
  });

  it("passes the body through and flags ?appeal=1", async () => {
    const res = await fetch(`${base}/api/agreements/${AGREEMENT_ID}/milestones/2/adjudicate?appeal=1`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-token": VERIFIER },
      body: JSON.stringify({ clause: CLAUSE, evidence: [{ ref: "manifest" }] }),
    });
    expect(res.status).toBe(200);
    expect(calls.at(-1)).toMatchObject({ params: { id: AGREEMENT_ID, m: "2" }, options: { appeal: true } });
    expect((calls.at(-1)?.body as { clause: string }).clause).toBe(CLAUSE);
  });
});

describe("absent adjudicator", () => {
  it("answers 501 rather than a fabricated verdict when the handler is not wired", async () => {
    const handlers = {
      registry: REGISTRY,
      createAgreement: async () => ({}),
      draftAgreement: async () => ({}),
      uploadEvidence: async () => ({}),
      commitEvidence: async () => ({}),
      submitEvidence: async () => ({}),
      evaluate: async () => ({}),
      compilePolicy: async () => ({}),
      walrusClock: async () => ({}),
      demoActors: () => ({ payer: "0x1", payee: "0x2", verifier: "0x3", walrusWriter: "0x4", registry: "0x5" }),
      listAgreements: () => ({}),
      getAgreement: () => ({}),
      receipts: () => ({}),
      getReceipt: () => ({}),
    };
    const api = createApi(handlers as never, null, 0);
    const server = api.server.listen(0);
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const port = (server.address() as AddressInfo).port;
    const res = await fetch(`http://127.0.0.1:${port}/api/agreements/${AGREEMENT_ID}/milestones/2/adjudicate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clause: CLAUSE, evidence: [] }),
    });
    expect(res.status).toBe(501);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
});
