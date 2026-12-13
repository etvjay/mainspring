import { describe, expect, it } from "vitest";
import { ACCEPT_SELECTOR, acceptanceCalldata, counterpartyLink } from "../src/lib/acceptance";

const AGREEMENT = `0x${"ab".repeat(32)}`;
const TERMS = `0x${"cd".repeat(32)}`;

describe("the countersignature calldata", () => {
  it("pins the selector the registry deploys", () => {
    // cast sig "acceptAgreement(bytes32,bytes32)" -> 0x8dbe1a11. If the contract renames the
    // function, this test is the tripwire: the page would otherwise send a call that reverts.
    expect(ACCEPT_SELECTOR).toBe("0x8dbe1a11");
  });

  it("encodes two bytes32 arguments, each 32 bytes", () => {
    const data = acceptanceCalldata(AGREEMENT, TERMS);
    expect(data.startsWith(ACCEPT_SELECTOR)).toBe(true);
    expect(data.slice(10)).toBe(`${"ab".repeat(32)}${"cd".repeat(32)}`);
    expect((data.length - 10) / 2).toBe(64);
  });

  it("pads a short value rather than truncating it", () => {
    const data = acceptanceCalldata("0x01", "0x02");
    expect(data.slice(10)).toBe(`${"0".repeat(62)}01${"0".repeat(62)}02`);
  });
});

describe("the counterparty link", () => {
  it("opens the agreement on the signing panel, with the site's base path", () => {
    expect(counterpartyLink("https://example.com", "/mainspring/", AGREEMENT)).toBe(
      `https://example.com/mainspring/app/a/?id=${AGREEMENT}&sign=1`,
    );
  });

  it("does not double the slash when the base is empty or trailing", () => {
    expect(counterpartyLink("https://example.com/", "/", AGREEMENT)).toBe(
      `https://example.com/app/a/?id=${AGREEMENT}&sign=1`,
    );
  });

  it("names the agreement in a query the static host serves, not a path it does not", () => {
    const url = new URL(counterpartyLink("https://example.com", "/mainspring/", AGREEMENT));
    expect(url.pathname).toBe("/mainspring/app/a/");
    expect(url.searchParams.get("id")).toBe(AGREEMENT);
    expect(url.searchParams.get("sign")).toBe("1");
  });
});
