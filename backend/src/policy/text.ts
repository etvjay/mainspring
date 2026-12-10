/**
 * The agreement's own text, cut into sentences and compared without guessing.
 *
 * Grounding is a string identity, not a similarity score. A compiler's source is grounded only when
 * it is the same sentence the parties wrote, after collapsing whitespace. Keeping the splitter and
 * the comparison here means the compiler and the gate cannot drift into two different notions of
 * "the same sentence".
 */

/** A sentence with its offset in the agreement, so provenance can point at the exact words. */
export interface Sentence {
  text: string;
  offset: number;
}

/**
 * Sentence splitting that keeps the boundaries the parties wrote.
 *
 * A terminator ends a sentence only when it is followed by whitespace and then something that can
 * start one, or by the end of the text. That single rule is what keeps `v1.4.0`, `handover.md` and
 * `90.5` inside their sentences; splitting them would mean quoting half a sentence as provenance,
 * and a clause grounded in half a sentence is not grounded at all.
 */
export function splitSentences(text: string): Sentence[] {
  const out: Sentence[] = [];
  const boundary = /[.!?]+(?=\s+[A-Z0-9"“(\[]|\s*$)/g;
  const push = (from: number, to: number) => {
    const raw = text.slice(from, to);
    const trimmed = raw.trim();
    if (trimmed.length === 0) return;
    out.push({ text: trimmed, offset: from + raw.indexOf(trimmed) });
  };

  // A blank line is a hard boundary even when the punctuation did not look like one. Paragraphs are
  // walked with absolute offsets rather than by cutting and rejoining strings, so a sentence after
  // the first paragraph still quotes the exact characters it occupies.
  const paragraphs: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  for (const match of text.matchAll(/\n\s*\n/g)) {
    paragraphs.push({ start: cursor, end: match.index ?? cursor });
    cursor = (match.index ?? cursor) + match[0].length;
  }
  paragraphs.push({ start: cursor, end: text.length });

  for (const paragraph of paragraphs) {
    const body = text.slice(paragraph.start, paragraph.end);
    let start = 0;
    for (const match of body.matchAll(boundary)) {
      const end = (match.index ?? 0) + match[0].length;
      push(paragraph.start + start, paragraph.start + end);
      start = end;
    }
    if (start < body.length) push(paragraph.start + start, paragraph.end);
  }
  return out;
}

/** Collapses runs of whitespace so a compiler's re-quoted sentence still matches the original. */
export function normalise(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Resolves a claimed source sentence to the agreement's own sentence, or `null` if it is not one. */
export function groundSource(
  claimed: string,
  sentences: readonly Sentence[],
): { sentence: Sentence; index: number } | null {
  const target = normalise(claimed);
  if (target.length === 0) return null;
  for (let index = 0; index < sentences.length; index++) {
    const candidate = sentences[index] as Sentence;
    if (normalise(candidate.text) === target) return { sentence: candidate, index };
  }
  return null;
}
