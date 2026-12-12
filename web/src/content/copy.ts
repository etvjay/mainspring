/**
 * Every string this page renders. Edit copy here and nowhere else.
 */

export const copy = {
  meta: {
    title: "Mainspring — agreements that settle themselves",
    description:
      "Money moves on the conditions people actually write. Evidence is sealed on Walrus, settlement lands on Arc, and an AI juror under a verifier's signature rules the parts no code can judge.",
  },

  header: {
    wordmark: "Mainspring",
    nav: [
      { label: "Protocol", href: "#protocol" },
      { label: "Evidence", href: "#layers" },
      { label: "Settlement", href: "#flow" },
      { label: "App", href: "/app/" },
    ],
    status: "Arc testnet · 5042002",
  },

  hero: {
    eyebrow: "AI-adjudicated escrow · Arc × Walrus",
    headline: ["The deal is the contract.", "The judge is AI. The money is on-chain."],
    subhead:
      "Money moves on the conditions people actually write — subjective, conditional, private. Evidence is sealed on Walrus, settlement lands on Arc, and an AI juror, under a verifier's signature, rules the parts no code can judge.",
    cta: { label: "See a live settlement", href: "/app/demo/" },
  },

  proof: {
    line: "One protocol for every evidence-based agreement",
    logos: ["Arc", "Walrus", "Sui", "Seal", "Morse"],
  },

  protocol: {
    eyebrow: "The protocol",
    heading: ["One protocol.", "Nothing in between."],
    caption:
      "Escrow, evidence and adjudication in one flow: the agreement text becomes a policy, the policy becomes money, and the parts it cannot read go to a juror that signs its verdict.",
    columns: [
      {
        shape: "circle",
        title: "Settlement",
        meta: "Arc",
        body: "USDC escrow on Arc. A stage releases when both parties sign, or when the juror rules and the verifier attests.",
      },
      {
        shape: "square",
        title: "Evidence",
        meta: "Walrus · Morse",
        body: "The ciphertext manifest is committed on Walrus, and a Morse receipt proves it landed before the deadline.",
      },
      {
        shape: "triangle",
        title: "Privacy",
        meta: "Seal",
        body: "Seal threshold encryption keeps the file closed to everyone the policy does not name — including the operator.",
      },
      {
        shape: "hexagon",
        title: "Adjudication",
        meta: "AI juror · verifier-signed",
        body: "An AI juror grades the evidence against a signed rubric, and the verifier's signature is what the chain acts on.",
      },
    ],
  },

  flow: {
    eyebrow: "How a stage settles",
    heading: "From clause to payout.",
    body: "It starts when the clause is registered: the payer locks USDC, evidence is sealed and stored, a juror rules and a verifier signs, and Arc releases the agreed share, then the receipt is written back to Walrus, ready for the next stage.",
    legend: [
      { kind: "actor", label: "Glass cube · actor and role" },
      { kind: "hop", label: "Beam · one hop, in order" },
      { kind: "receipt", label: "Mint beam · written back" },
    ],
    start: { title: "Clause", meta: "registration" },
    end: { title: "Settled", meta: "receipt written back" },
    nodes: [
      { id: "clause", title: "Clause", meta: "registration" },
      { id: "arc", title: "Arc", meta: "settlement" },
      { id: "seal", title: "Seal", meta: "privacy" },
      { id: "walrus", title: "Walrus", meta: "evidence" },
      { id: "protocol", title: "Protocol", meta: "orchestration" },
      { id: "juror", title: "Juror", meta: "judgment" },
      { id: "verifier", title: "Verifier", meta: "signature" },
      { id: "settled", title: "Settled", meta: "receipt written back" },
    ],
    steps: [
      {
        title: "Register + escrow",
        short: "register + escrow",
        actor: "Arc · settlement",
        detail: "Payer locks USDC · stage LOCKED → OPEN",
        caption: "The clause is registered, the payer locks USDC, and the stage opens.",
      },
      {
        title: "Seal the evidence",
        short: "seal evidence",
        actor: "Seal · privacy",
        detail: "Evidence encrypted under the agreement policy",
        caption: "Evidence is encrypted under the policy; only the parties it names can open it.",
      },
      {
        title: "Store on Walrus",
        short: "store on Walrus",
        actor: "Walrus · evidence",
        detail: "Ciphertext published · only the hash is committed",
        caption: "The ciphertext lands on Walrus; a Morse receipt proves it arrived inside the deadline.",
      },
      {
        title: "Submit proof",
        short: "submit proof",
        actor: "Protocol · orchestration",
        detail: "evidenceHash written · the subscriber sees it, no cron",
        caption: "The protocol commits the evidence hash to Arc with no cron and no operator in the loop.",
      },
      {
        title: "AI juror rules",
        short: "juror rules",
        actor: "Juror · judgment",
        detail: "Graded verdict, every finding cited",
        caption: "An AI juror grades the evidence against the clause and rules, citing every finding.",
      },
      {
        title: "Verifier signs",
        short: "verifier signs",
        actor: "Verifier · signature",
        detail: "releaseBps + verdictHash, signed EIP-712",
        caption: "The verifier signs the verdict as an EIP-712 attestation, the one input Arc will act on.",
      },
      {
        title: "Arc settles + writes back",
        short: "settle + write back",
        actor: "Arc → Walrus · write-back",
        detail: "Agreed share released or refunded · receipt written back",
        caption:
          "Arc releases the agreed share and writes the receipt back to Walrus. The stage is settled; the next one starts from here.",
      },
    ],
    stepOf: "Step",
    finalLabel: "Settled",
  },

  why: {
    eyebrow: "Why not just escrow",
    heading: "Every escrow ends in a judgement.",
    body: "Ordinary escrow hands that judgement to a person, and the money waits while they read the file. A plain smart-contract escrow skips it, so it only works on clauses a machine can check. Mainspring keeps the settlement automatic and keeps the judgement.",
    columns: [
      { title: "Ordinary escrow", meta: "A third party holds the funds" },
      { title: "Plain smart-contract escrow", meta: "Code, on conditions" },
      { title: "Mainspring", meta: "Code, on a verdict" },
    ],
    rows: [
      {
        label: "Who releases",
        cells: [
          "A person or a bank, after reading the file.",
          "The contract, once its condition passes.",
          "A juror's verdict, signed by a verifier.",
        ],
      },
      {
        label: "What it can judge",
        cells: [
          "Anything, because a person decides. The same file can be read two ways.",
          "Only what a contract can check: a timestamp, a balance, a signature.",
          "The judgement clauses: good enough, normal size, on time.",
        ],
      },
      {
        label: "Time to settle",
        cells: [
          "Days, plus whatever the dispute takes.",
          "Seconds, when the condition is one it can read.",
          "One ruling per stage, then one transaction.",
        ],
      },
      {
        label: "Evidence",
        cells: [
          "Emails, PDFs and screenshots, held by whoever happens to have them.",
          "None. What the chain cannot see, the contract cannot weigh.",
          "Sealed on Walrus, hash committed on Arc. Only the named parties decrypt.",
        ],
      },
      {
        label: "Disputes",
        cells: [
          "Lawyers, weeks, and an outcome nobody can audit.",
          "Nothing to dispute. The condition was true, or it was not.",
          "A graded verdict that cites the evidence, and a receipt anyone can verify.",
        ],
      },
    ],
  },

  layers: {
    eyebrow: "What each layer brings",
    heading: "Each layer taps the one before.",
    body: "Money, evidence, privacy, judgement, a signature and something to carry the stage forward. Read left to right: a stage only moves when the layer under it has done its part.",
    items: [
      {
        title: "Arc",
        meta: "Settlement",
        body: "Holds the escrow, runs the stage state machine and releases real USDC. The chain is the only source of truth for what money moved and what a stage may do next.",
      },
      {
        title: "Walrus",
        meta: "Storage · Morse receipt",
        body: "Content addressed storage. Evidence and receipts stay readable and verifiable off the chain, and a Morse receipt proves the blob landed before the deadline.",
      },
      {
        title: "Seal",
        meta: "Privacy",
        body: "Threshold encryption under the agreement's policy. Only the parties it names can decrypt. Arc commits a hash, and the file stays closed to everyone else, the operator included.",
      },
      {
        title: "AI juror",
        meta: "Judgement",
        body: "Rules on the clauses no code can check, and returns a graded verdict that cites the evidence behind it. Good enough, normal size, on time.",
      },
      {
        title: "Verifier",
        meta: "Attestation · EIP-712",
        body: "Turns the verdict into an attestation the contract acts on. Auditable and swappable: a person, an agent, or a TEE.",
      },
      {
        title: "Protocol service",
        meta: "Orchestration · no keys, no cron",
        body: "Watches the chain and carries each stage forward on the event that opened it. Holds no key that can move money, and schedules nothing.",
      },
    ],
  },

  vision: "Agreements are just the first shape Mainspring takes — SLAs, agent work and procurement run on the same primitive.",

  footer: {
    wordmark: "Mainspring",
    note: "Escrow, evidence and adjudication on Arc × Walrus.",
    legal: "Testnet software. No mainnet funds are at risk.",
  },
} as const;
