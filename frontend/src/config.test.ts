import { describe, expect, it } from "vitest";
import { resolveApiMode } from "./config";

describe("api mode", () => {
  it("defaults to the live protocol, never to sample data", () => {
    expect(resolveApiMode(undefined)).toBe("http");
    expect(resolveApiMode("")).toBe("http");
    expect(resolveApiMode("http")).toBe("http");
  });

  it("only renders sample data when the build opts in by name", () => {
    expect(resolveApiMode("mock")).toBe("mock");
    expect(resolveApiMode("MOCK")).toBe("http");
  });
});
