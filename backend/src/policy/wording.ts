/**
 * The writing discipline for every human-facing string the compiler produces.
 *
 * A rubric is signed by people. A clause that hedges ("it is important to note"), hides who acts
 * ("the system", "the parties"), burns an em dash, or sells ("seamless", "world-class") reads as
 * marketing rather than as an obligation. The prompt asks the model for this; this module is what
 * the tests assert and what the gate enforces. Only generated strings pass through here. A quoted
 * source sentence is evidence and is never rewritten.
 */

/** Filler and hedging: words that add no obligation and hide one. */
const FILLER = [
  "it is important to note",
  "it should be noted",
  "it is worth noting",
  "needless to say",
  "as mentioned",
  "as noted",
  "please note",
  "note that",
  "in order to",
  "at the end of the day",
  "basically",
  "essentially",
  "obviously",
  "clearly",
  "simply",
  "perhaps",
  "possibly",
  "presumably",
  "arguably",
  "generally",
  "typically",
  "usually",
  "somewhat",
  "kindly",
  "please",
];

/** Adverbs that turn a check into a hope. */
const VAGUE_QUALIFIERS = [
  "reasonable",
  "reasonably",
  "satisfactory",
  "satisfactorily",
  "appropriate",
  "appropriately",
  "timely",
  "where possible",
  "best efforts",
  "good faith",
  "high quality",
  "commercially reasonable",
];

/** Selling words. An obligation describes a fact, never a benefit. */
const MARKETING = [
  "seamless",
  "seamlessly",
  "robust",
  "cutting-edge",
  "world-class",
  "best-in-class",
  "state-of-the-art",
  "powerful",
  "delightful",
  "innovative",
  "revolutionary",
  "effortless",
  "unparalleled",
  "premium",
  "next-generation",
  "game-changing",
  "industry-leading",
  "leading-edge",
];

/** Actors a reader cannot find. The rule is to name the person or the producer instead. */
const ANONYMOUS_ACTORS = ["the system", "the parties", "the party", "the platform", "the tool"];

/**
 * Returns every way a generated string breaks the discipline. An empty array means it is clean.
 * Each problem names the offending phrase so a repair prompt can quote it back.
 */
export function wordingProblems(text: string): string[] {
  const problems: string[] = [];
  // A phrase quoted from the agreement is evidence, not the compiler's own word choice: asking what
  // "reasonable" means is exactly what the discipline requires.
  const unquoted = text.replace(/"[^"]*"/g, '""').replace(/“[^”]*”/g, '""');
  const lower = unquoted.toLowerCase();

  for (const phrase of [...FILLER, ...VAGUE_QUALIFIERS, ...MARKETING]) {
    if (lower.includes(phrase)) {
      const kind = VAGUE_QUALIFIERS.includes(phrase)
        ? "vague qualifier"
        : MARKETING.includes(phrase)
          ? "marketing adjective"
          : "filler or hedge";
      problems.push(`${kind} "${phrase}"`);
    }
  }

  if (text.includes("—")) problems.push("em dash");
  for (const actor of ANONYMOUS_ACTORS) {
    if (lower.includes(actor)) problems.push(`anonymous actor "${actor}"; name the actor or the source`);
  }

  const terminators = unquoted.match(/[.!?]+(?=\s|$)/g) ?? [];
  if (terminators.length > 1) problems.push("more than one sentence; keep one idea per sentence");

  return problems;
}
