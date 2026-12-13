/**
 * The static host's fallback page carries the agreement view, because `/app/a/<agreement id>` is a
 * path no static build has a file for. Two pages mount the same view, so they must offer it the same
 * containers: the counterparty panel in particular, which is where a payee signs a shared link.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");

const containers = (html: string): string[] =>
  [...new Set(html.match(/data-agr[a-z-]*/g) ?? [])].sort();

describe("the fallback page and the agreement route", () => {
  it("give the agreement view the same containers", () => {
    const fallback = containers(read("../src/pages/404.astro"));
    const route = containers(read("../src/components/app/AgreementSurface.astro"));
    // `data-agreement` wraps both; the fallback also names its not-found section.
    const missing = route.filter((name) => !fallback.includes(name));
    expect(missing, `404.astro is missing ${missing.join(", ")}`).toEqual([]);
  });

  it("keeps the counterparty panel, which the shared link exists to reach", () => {
    expect(read("../src/pages/404.astro")).toContain("data-agr-counterparty");
  });
});
