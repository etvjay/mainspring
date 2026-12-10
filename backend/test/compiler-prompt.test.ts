/**
 * The policy compiler's contract with the people who sign its output.
 *
 * Every test here is a refusal or an invariant, not a prose match: a model that invents a sentence,
 * names a value the evidence cannot supply, asks a question without quoting the words that caused
 * it, or breaks the writing discipline is refused. The golden fixture is the one place prose is
 * compared byte for byte, and only for the deterministic compiler, whose output is stable by
 * construction.
 */
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import type { Rubric } from "@mainspring/shared";
import { renderRubric, rubricHash, validateRubric } from "@mainspring/shared";
import { keccak256, toBytes } from "viem";
import { describe, expect, it } from "vitest";
import { createApi } from "../src/api/server.js";
import { type CompileInput, type PolicyCompiler, compileAgreement } from "../src/policy/compile.js";
import {
  DeterministicCompiler,
  OpenAiCompatibleCompiler,
  describeCompiler,
  selectCompiler,
} from "../src/policy/compilers.js";
import { parseProposalJson } from "../src/policy/schema.js";
import { splitSentences } from "../src/policy/text.js";
import { wordingProblems } from "../src/policy/wording.js";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const AGREEMENT = fixture("freelance-agreement.txt").trim();
const GOLDEN = JSON.parse(fixture("freelance-golden.json")) as {
  agreementId: `0x${string}`;
  compiler: string;
  model: string | null;
  rubricHash: string;
  digestHash: string;
};
const GOLDEN_RUBRIC = JSON.parse(fixture("freelance-rubric.json")) as Rubric;

/** A compiler that proposes exactly what a model returned, so the gate is the only thing tested. */
function proposing(proposal: unknown): PolicyCompiler {
  return { id: "model:test", propose: async () => proposal as never };
}

/** A model reply for the fixture's first sentence, with one field replaced. */
function reply(mutate: (clause: Record<string, unknown>) => void): Record<string, unknown> {
  const clause: Record<string, unknown> = {
    id: "c1",
    source: "The evidence must report at least 40 tests passing.",
    kind: "mechanical",
    threshold: 1,
    evidence: { fileTypes: [], eventTypes: [] },
    check: { predicate: { path: "metrics.testsPassing", op: ">=", value: 40 } },
  };
  mutate(clause);
  return { clauses: [clause], clarify: [] };
}

describe("proposal schema", () => {
  it("refuses an unknown kind instead of guessing one", async () => {
    const result = await compileAgreement(
      { agreement: AGREEMENT },
      proposing(
        reply((clause) => {
          clause.kind = "vibes";
        }),
      ),
    );
    expect(result.status).toBe("refused");
    expect(result.policyHash).toBeNull();
    expect(result.refused[0]?.reason).toContain('unknown kind "vibes"');
  });

  it("refuses a missing source sentence", async () => {
    const result = await compileAgreement(
      { agreement: AGREEMENT },
      proposing(
        reply((clause) => {
          clause.source = undefined as never;
        }),
      ),
    );
    expect(result.status).toBe("refused");
    expect(result.refused[0]?.reason).toContain("missing source sentence");
  });

  it("refuses a source that is not a verbatim sentence of the agreement", async () => {
    const result = await compileAgreement(
      { agreement: AGREEMENT },
      proposing(
        reply((clause) => {
          clause.source = "The evidence must report at least 40 tests passing in total.";
        }),
      ),
    );
    expect(result.status).toBe("refused");
    expect(result.policyHash).toBeNull();
    expect(result.refused[0]?.reason).toContain("not a sentence of the agreement");
  });

  it("refuses a threshold outside the bounds its kind can settle", async () => {
    const mechanical = await compileAgreement(
      { agreement: AGREEMENT },
      proposing(
        reply((clause) => {
          clause.threshold = 2;
        }),
      ),
    );
    expect(mechanical.status).toBe("refused");
    expect(mechanical.refused[0]?.reason).toContain("outside 1 for a mechanical clause");

    const judgement = await compileAgreement(
      { agreement: AGREEMENT },
      proposing({
        clauses: [
          {
            id: "c1",
            source: "The evidence must address the following risks: row ordering, duplicate accounts, rollback.",
            kind: "judgement",
            threshold: 2,
            evidence: { fileTypes: [], eventTypes: [] },
            check: {
              question: "Which risks does the evidence quote?",
              bar: "One quote per risk.",
              risks: ["row ordering", "duplicate accounts", "rollback"],
            },
          },
        ],
        clarify: [],
      }),
    );
    expect(judgement.status).toBe("refused");
    expect(judgement.refused[0]?.reason).toContain("must equal the 3 named risks");
  });

  it("refuses a check that reads a value the evidence cannot supply", async () => {
    const result = await compileAgreement(
      { agreement: AGREEMENT },
      proposing(
        reply((clause) => {
          clause.check = { predicate: { path: "metrics.timeMachines", op: ">=", value: 1 } };
        }),
      ),
    );
    expect(result.status).toBe("refused");
    expect(result.refused[0]?.reason).toContain('the evidence manifest has no metric "metrics.timeMachines"');
  });

  it("refuses a predicate whose operator cannot read its value", async () => {
    const result = await compileAgreement(
      { agreement: AGREEMENT },
      proposing(
        reply((clause) => {
          clause.check = { predicate: { path: "metrics.testsPassing", op: ">=", value: "forty" } };
        }),
      ),
    );
    expect(result.status).toBe("refused");
    expect(result.refused[0]?.reason).toContain("operator >= needs a numeric value");
  });

  it("refuses a sourced assertion on a nested claims path", async () => {
    const result = await compileAgreement(
      { agreement: AGREEMENT },
      proposing({
        clauses: [
          {
            id: "c1",
            source: "The release is published as tag v2.1.0 in etvjay/ledger-import.",
            kind: "sourced",
            threshold: 1,
            evidence: { fileTypes: [], eventTypes: ["release.published"] },
            check: {
              eventType: "release.published",
              sourceId: "github:etvjay/ledger-import",
              assert: [{ path: "release.tag", op: "==", value: "v2.1.0" }],
            },
          },
        ],
        clarify: [],
      }),
    );
    expect(result.status).toBe("refused");
    expect(result.refused[0]?.reason).toContain("one claim name");
  });

  it("refuses a duplicate clause id rather than renumbering it", async () => {
    const clause = (reply(() => {}).clauses as Array<Record<string, unknown>>)[0] as Record<string, unknown>;
    const result = await compileAgreement(
      { agreement: AGREEMENT },
      proposing({ clauses: [clause, { ...clause }], clarify: [] }),
    );
    expect(result.status).toBe("refused");
    expect(result.refused.map((entry) => entry.reason).join(" ")).toContain("duplicate clause id c1");
  });
});

describe("ambiguity", () => {
  it("asks one question per ambiguity, quoting the phrase that caused it, and returns no hash", async () => {
    const sentence = "The client releases the final payment after the report is delivered.";
    const result = await compileAgreement(
      { agreement: sentence },
      proposing({
        clauses: [],
        clarify: [
          {
            sentence,
            phrase: "the report",
            question: 'Which document does "the report" name?',
          },
        ],
      }),
    );
    expect(result.status).toBe("needs_clarification");
    expect(result.policyHash).toBeNull();
    expect(result.clarify).toHaveLength(1);
    expect(result.clarify[0]?.phrase).toBe("the report");
    expect(result.clarify[0]?.question).toContain("the report");
  });

  it("refuses a clarification about words the agreement never wrote", async () => {
    const sentence = "The client releases the final payment after the report is delivered.";
    const result = await compileAgreement(
      { agreement: sentence },
      proposing({
        clauses: [],
        clarify: [{ sentence, phrase: "the audit", question: 'Which document does "the audit" name?' }],
      }),
    );
    expect(result.status).toBe("refused");
    expect(result.refused[0]?.reason).toContain("does not appear in that sentence");
  });

  it("refuses a question that does not quote its phrase", async () => {
    const sentence = "The client releases the final payment after the report is delivered.";
    const result = await compileAgreement(
      { agreement: sentence },
      proposing({
        clauses: [],
        clarify: [{ sentence, phrase: "the report", question: "Which document does the client mean?" }],
      }),
    );
    expect(result.status).toBe("refused");
    expect(result.refused[0]?.reason).toContain("must quote the phrase");
  });
});

describe("model replies and the repair loop", () => {
  /** A fetch double: replies in order and records every request body. */
  function fakeFetch(replies: Array<{ status?: number; body?: unknown; text?: string }>) {
    const calls: Array<Record<string, unknown>> = [];
    const impl = (async (_url: string, init: RequestInit) => {
      calls.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      const reply = replies[Math.min(calls.length - 1, replies.length - 1)] as (typeof replies)[number];
      if (reply.body !== undefined) {
        return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 });
      }
      return new Response(reply.text ?? "", { status: reply.status ?? 200 });
    }) as unknown as typeof fetch;
    return { impl, calls };
  }

  const chat = (content: unknown) => ({
    body: { choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }] },
  });

  const options = (fetchImpl: typeof fetch) => ({
    baseUrl: "https://model.test/v1",
    apiKey: "test-key",
    model: "zai-org/GLM-5.3-Flash",
    fetchImpl,
  });

  it("feeds validation errors back once, then accepts the repaired reply", async () => {
    const invalid = reply((clause) => {
      clause.kind = "vibes";
    });
    const valid = reply(() => {});
    const { impl, calls } = fakeFetch([chat(invalid), chat(valid)]);
    const compiler = new OpenAiCompatibleCompiler(options(impl));
    const result = await compileAgreement({ agreement: AGREEMENT }, compiler);

    expect(result.status).toBe("compiled");
    expect(result.rubric?.clauses[0]?.id).toBe("c1");
    expect(calls).toHaveLength(2);
    const repair = JSON.stringify((calls[1]?.messages as Array<{ content: string }>)[3]?.content ?? "");
    expect(repair).toContain("failed validation");
    expect(repair).toContain("unknown kind");
  });

  it("refuses after the one repair attempt fails, and carries the validation errors", async () => {
    const invalid = reply((clause) => {
      clause.threshold = 9;
    });
    const { impl, calls } = fakeFetch([chat(invalid), chat(invalid)]);
    const compiler = new OpenAiCompatibleCompiler(options(impl));
    const result = await compileAgreement({ agreement: AGREEMENT }, compiler);

    expect(result.status).toBe("refused");
    expect(result.policyHash).toBeNull();
    expect(calls).toHaveLength(2);
    expect(result.refused[0]?.reason).toContain("invalid proposal");
    expect(result.refused[0]?.reason).toContain("outside 1 for a mechanical clause");
  });

  it("strips a markdown fence around the JSON", () => {
    const parsed = parseProposalJson('```json\n{"clauses":[],"clarify":[]}\n```');
    expect("value" in parsed).toBe(true);
  });

  it("strips a preamble sentence before the JSON", () => {
    const parsed = parseProposalJson('Here is the rubric you asked for:\n{"clauses":[],"clarify":[]}');
    expect("value" in parsed && parsed.value).toEqual({ clauses: [], clarify: [] });
  });

  it("treats a fenced reply through the full compiler path", async () => {
    const fenced = `\`\`\`json\n${JSON.stringify(reply(() => {}))}\n\`\`\``;
    const { impl } = fakeFetch([chat(fenced)]);
    const result = await compileAgreement({ agreement: AGREEMENT }, new OpenAiCompatibleCompiler(options(impl)));
    expect(result.status).toBe("compiled");
  });

  it("names the model id when the endpoint returns 404", async () => {
    const { impl } = fakeFetch([{ status: 404, text: "not found" }]);
    const compiler = new OpenAiCompatibleCompiler(options(impl));
    await expect(compiler.propose({ agreement: AGREEMENT } as CompileInput)).rejects.toThrow(
      'model "zai-org/GLM-5.3-Flash" (404)',
    );
  });

  it("never puts the API key in an error message", async () => {
    const { impl } = fakeFetch([{ status: 500, text: "boom" }]);
    const compiler = new OpenAiCompatibleCompiler(options(impl));
    let message = "";
    try {
      await compiler.propose({ agreement: AGREEMENT } as CompileInput);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("500");
    expect(message).not.toContain("test-key");
  });
});

describe("compiler selection", () => {
  it("uses the deterministic compiler when the key or model is absent", () => {
    expect(describeCompiler({})).toEqual({ id: "deterministic-stub/1", kind: "deterministic", model: null });
    expect(describeCompiler({ POLICY_COMPILER_API_KEY: "k" }).kind).toBe("deterministic");
  });

  it("keeps the model id exactly as configured, slash and case included", () => {
    const status = describeCompiler({
      POLICY_COMPILER_API_KEY: "k",
      POLICY_COMPILER_MODEL: "zai-org/GLM-5.3-Flash",
      POLICY_COMPILER_BASE_URL: "https://api.tokenfactory.us-north1.nebius.com/v1/",
    });
    expect(status).toEqual({
      id: "model:zai-org/GLM-5.3-Flash",
      kind: "model",
      model: "zai-org/GLM-5.3-Flash",
    });
    expect(
      selectCompiler({ POLICY_COMPILER_API_KEY: "k", POLICY_COMPILER_MODEL: "zai-org/GLM-5.3-Flash" }),
    ).toBeInstanceOf(OpenAiCompatibleCompiler);
  });
});

describe("writing discipline", () => {
  it("flags filler, hedging, anonymous actors, em dashes, marketing and multi-sentence strings", () => {
    const cases = [
      "It is important to note that the client pays.",
      'The platform verifies "the report".',
      "The client pays — after approval.",
      "A seamless handover is required.",
      "The client pays. The payee delivers.",
    ];
    for (const text of cases) expect(wordingProblems(text).length, text).toBeGreaterThan(0);
    expect(wordingProblems('Which document does "the report" name?')).toEqual([]);
    expect(wordingProblems("The evidence must include pipeline-notes.md.")).toEqual([]);
  });

  it("passes every generated clause string in the golden rubric", async () => {
    const result = await compileAgreement({ agreement: AGREEMENT }, new DeterministicCompiler());
    expect(result.status).toBe("compiled");
    for (const clause of result.rubric?.clauses ?? []) {
      if (clause.kind === "judgement") {
        expect(wordingProblems(clause.check.question)).toEqual([]);
        expect(wordingProblems(clause.check.bar)).toEqual([]);
      }
    }
    const rendered = renderRubric(result.rubric as Rubric, {
      agreementId: GOLDEN.agreementId,
      compiler: result.compiler,
      model: null,
    });
    // Comments the renderer adds about a clause are its own words and must follow the discipline.
    const generated = rendered.markdown
      .split("\n")
      .filter((line) => line.startsWith("Settles by: ") || line.startsWith("Question: ") || line.startsWith("Bar: "))
      .map((line) => line.slice(line.indexOf(": ") + 2));
    expect(generated.length).toBeGreaterThan(0);
    for (const line of generated) expect(wordingProblems(line), line).toEqual([]);
  });

  it("keeps every refusal reason inside the writing discipline", async () => {
    const scenarios = [
      reply((clause) => {
        clause.kind = "vibes";
      }),
      reply((clause) => {
        clause.check = { predicate: { path: "metrics.timeMachines", op: ">=", value: 1 } };
      }),
      reply((clause) => {
        clause.source = "A sentence nobody wrote.";
      }),
      reply((clause) => {
        clause.threshold = 4;
      }),
    ];
    for (const scenario of scenarios) {
      const result = await compileAgreement({ agreement: AGREEMENT }, proposing(scenario));
      expect(result.status).toBe("refused");
      for (const entry of result.refused) expect(wordingProblems(entry.reason), entry.reason).toEqual([]);
    }
  });

  it("passes the deterministic compiler's clarifying questions", async () => {
    const result = await compileAgreement(
      { agreement: "The contractor delivers a satisfactory handover at a reasonable time." },
      new DeterministicCompiler(),
    );
    expect(result.status).toBe("needs_clarification");
    for (const item of result.clarify) {
      expect(item.question.toLowerCase()).toContain(item.phrase.toLowerCase());
      expect(wordingProblems(item.question)).toEqual([]);
    }
  });
});

describe("renderer", () => {
  const context = { agreementId: GOLDEN.agreementId, compiler: "deterministic-stub/1", model: null };

  it("renders the same bytes for the same rubric", () => {
    const first = renderRubric(GOLDEN_RUBRIC, context);
    const second = renderRubric(GOLDEN_RUBRIC, context);
    expect(first.markdown).toBe(second.markdown);
    expect(first.digest).toBe(second.digest);
    expect(first.digestHash).toBe(second.digestHash);
  });

  it("binds the digest to a hash of the exact plain text", () => {
    const rendered = renderRubric(GOLDEN_RUBRIC, context);
    expect(rendered.digestHash).toBe(keccak256(toBytes(rendered.digest)));
    expect(rendered.digestHash).toBe(GOLDEN.digestHash);
  });

  it("includes the agreement, rubric hash, compiler and model in both forms", () => {
    const rendered = renderRubric(GOLDEN_RUBRIC, context);
    for (const value of [GOLDEN.agreementId, GOLDEN.rubricHash, "deterministic-stub/1", "none"]) {
      expect(rendered.markdown).toContain(value);
      expect(rendered.digest).toContain(value);
    }
    for (const clause of GOLDEN_RUBRIC.clauses) {
      const source = clause.source.replace(/\s+/g, " ").trim();
      expect(rendered.markdown).toContain(`> ${source}`);
      expect(rendered.digest).toContain(`source ${source}`);
      expect(rendered.markdown).toContain(`## ${clause.id}. ${clause.kind}`);
      expect(rendered.markdown).toContain(`Threshold: ${clause.threshold} of`);
      expect(rendered.markdown).toContain("Evidence required: ");
    }
  });

  it("changes the digest when the rubric changes", () => {
    const changed: Rubric = {
      version: 1,
      clauses: GOLDEN_RUBRIC.clauses.map((clause) =>
        clause.id === "c1" ? { ...clause, threshold: clause.threshold + 1 } : clause,
      ),
    };
    expect(renderRubric(changed, context).digest).not.toBe(renderRubric(GOLDEN_RUBRIC, context).digest);
  });
});

describe("golden fixture", () => {
  it("compiles the two-stage agreement to the committed rubric and hash", async () => {
    const result = await compileAgreement({ agreement: AGREEMENT }, new DeterministicCompiler());
    expect(result.status).toBe("compiled");
    expect(result.rubric).toEqual(GOLDEN_RUBRIC);
    expect(result.policyHash).toBe(GOLDEN.rubricHash);
    expect(rubricHash(result.rubric as Rubric)).toBe(GOLDEN.rubricHash);
    expect(validateRubric(result.rubric as Rubric)).toEqual([]);
    expect(result.clauses.map((clause) => clause.kind)).toEqual([
      "mechanical",
      "sourced",
      "mechanical",
      "acceptance",
      "judgement",
      "mechanical",
      "acceptance",
    ]);
    for (const entry of result.provenance) {
      expect(AGREEMENT.slice(entry.offset).startsWith(entry.source)).toBe(true);
    }
  });

  it("renders the committed markdown and digest byte for byte", async () => {
    const result = await compileAgreement({ agreement: AGREEMENT }, new DeterministicCompiler());
    const rendered = renderRubric(result.rubric as Rubric, {
      agreementId: GOLDEN.agreementId,
      compiler: result.compiler,
      model: GOLDEN.model,
    });
    expect(rendered.markdown).toBe(fixture("freelance-rubric.md"));
    expect(rendered.digest).toBe(fixture("freelance-rubric.digest.txt"));
    expect(rendered.digestHash).toBe(GOLDEN.digestHash);
  });

  it("holds a model's output to the same schema and grounding gate as the stub's", async () => {
    const modelShaped = {
      clauses: GOLDEN_RUBRIC.clauses.map((clause) => ({
        id: clause.id,
        kind: clause.kind,
        source: clause.source,
        threshold: clause.threshold,
        evidence: clause.evidence,
        check: clause.check,
      })),
      clarify: [],
    };
    const accepted = await compileAgreement({ agreement: AGREEMENT }, proposing(modelShaped));
    expect(accepted.status).toBe("compiled");
    expect(accepted.policyHash).toBe(GOLDEN.rubricHash);

    // The same shape with one sentence altered is refused whole: wording may differ, provenance may not.
    const altered = structuredClone(modelShaped);
    (altered.clauses[2] as Record<string, unknown>).source = "The evidence must report at least 40 passing tests.";
    const refused = await compileAgreement({ agreement: AGREEMENT }, proposing(altered));
    expect(refused.status).toBe("refused");
    expect(refused.policyHash).toBeNull();
  });

  it("skips live compilation when no model is configured, and reports the invariant when it is", async () => {
    const compiler = selectCompiler();
    if (compiler.id === "deterministic-stub/1") {
      expect(compiler.id).toBe("deterministic-stub/1");
      return;
    }
    const result = await compileAgreement({ agreement: AGREEMENT }, compiler);
    // The model's wording may differ, so assert structure and grounding, never prose equality.
    if (result.status === "compiled") {
      expect(validateRubric(result.rubric as Rubric)).toEqual([]);
      for (const clause of result.clauses)
        expect(splitSentences(AGREEMENT).map((s) => s.text)).toContain(clause.source);
      expect(result.policyHash).toBe(rubricHash(result.rubric as Rubric));
    } else {
      expect(result.policyHash).toBeNull();
      for (const item of result.clarify) expect(item.sentence).toContain(item.phrase);
      expect(["refused", "needs_clarification"]).toContain(result.status);
    }
  });
});

describe("multi-paragraph offsets", () => {
  it("keeps a later paragraph's sentence at its exact offset", () => {
    const text = "First paragraph sentence.\n\nSecond paragraph sentence.\nThird sentence.";
    const sentences = splitSentences(text);
    expect(sentences.map((sentence) => sentence.text)).toEqual([
      "First paragraph sentence.",
      "Second paragraph sentence.",
      "Third sentence.",
    ]);
    for (const sentence of sentences) {
      expect(text.slice(sentence.offset).startsWith(sentence.text)).toBe(true);
    }
  });
});

describe("/health and the compile response", () => {
  async function withServer<T>(
    compiler: { id: string; kind: "deterministic" | "model"; model: string | null },
    run: (base: string) => Promise<T>,
  ): Promise<T> {
    const handlers = {
      registry: `0x${"00".repeat(20)}`,
      compiler: () => compiler,
      compilePolicy: async (body: Record<string, unknown>) => {
        const result = await compileAgreement({ agreement: String(body.agreement ?? "") }, new DeterministicCompiler());
        return {
          ...result,
          ...(body.agreementId && result.rubric
            ? {
                rendered: renderRubric(result.rubric, {
                  agreementId: body.agreementId as `0x${string}`,
                  compiler: result.compiler,
                  model: null,
                }),
              }
            : {}),
        };
      },
      draftAgreement: async () => ({}),
      createAgreement: async () => ({}),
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
    const listening = api.server.listen(0);
    await new Promise((resolve) => listening.once("listening", resolve));
    const base = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;
    try {
      return await run(base);
    } finally {
      await new Promise((resolve) => listening.close(resolve));
    }
  }

  it("names the active compiler in /health", async () => {
    const status = { id: "model:zai-org/GLM-5.3-Flash", kind: "model" as const, model: "zai-org/GLM-5.3-Flash" };
    const body = await withServer(status, async (base) => {
      const res = await fetch(`${base}/health`);
      return (await res.json()) as Record<string, unknown>;
    });
    expect(body.compiler).toEqual(status);
  });

  it("returns a readable, signable render when the caller supplies an agreement id", async () => {
    const body = await withServer({ id: "deterministic-stub/1", kind: "deterministic", model: null }, async (base) => {
      const res = await fetch(`${base}/api/policies/compile`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-token": "p" },
        body: JSON.stringify({ agreement: AGREEMENT, agreementId: GOLDEN.agreementId }),
      });
      return (await res.json()) as Record<string, unknown>;
    });
    const rendered = body.rendered as { markdown: string; digest: string; digestHash: string };
    expect(body.status).toBe("compiled");
    expect(rendered.markdown).toBe(fixture("freelance-rubric.md"));
    expect(rendered.digestHash).toBe(GOLDEN.digestHash);
  });
});
