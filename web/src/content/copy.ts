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
      { label: "Evidence", href: "#protocol" },
      { label: "Settlement", href: "#protocol" },
    ],
    status: "Arc testnet · 5042002",
  },

  hero: {
    eyebrow: "AI-adjudicated escrow · Arc × Walrus",
    headline: ["The deal is the contract.", "The judge is AI. The money is on-chain."],
    subhead:
      "Money moves on the conditions people actually write — subjective, conditional, private. Evidence is sealed on Walrus, settlement lands on Arc, and an AI juror, under a verifier's signature, rules the parts no code can judge.",
    cta: { label: "See a live settlement", href: "#protocol" },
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
    body: "The clause becomes a policy. Evidence is sealed and stored. An AI juror rules, a verifier signs, and Arc releases the agreed share.",
    nodes: [
      { id: "arc", title: "Arc", meta: "USDC" },
      { id: "seal", title: "Seal", meta: "Policy" },
      { id: "walrus", title: "Walrus", meta: "Blob" },
      { id: "protocol", title: "Protocol", meta: "No cron" },
      { id: "juror", title: "Juror", meta: "Verdict" },
      { id: "verifier", title: "Verifier", meta: "EIP-712" },
    ],
    steps: [
      {
        title: "Register + escrow",
        actor: "Arc",
        detail: "Payer locks USDC · stage LOCKED → OPEN",
      },
      {
        title: "Seal",
        actor: "Seal",
        detail: "Evidence encrypted under the agreement policy",
      },
      {
        title: "Store",
        actor: "Walrus · Morse",
        detail: "Ciphertext published · only the hash is committed",
      },
      {
        title: "Submit proof",
        actor: "Protocol → Arc",
        detail: "evidenceHash written · the subscriber sees it, no cron",
      },
      {
        title: "Adjudicate",
        actor: "AI juror",
        detail: "Graded verdict, every finding cited",
      },
      {
        title: "Sign",
        actor: "Verifier",
        detail: "releaseBps + verdictHash, signed EIP-712",
      },
      {
        title: "Settle + write back",
        actor: "Arc → Walrus",
        detail: "Share released to the payee or refunded · receipt written back",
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
