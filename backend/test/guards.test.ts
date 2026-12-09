import { ATTESTATION_TYPES, ATTESTATION_TYPE_STRING, eip712Domain } from "@milestone/shared";
import { describe, expect, it, vi } from "vitest";
import { ArcClient, GasEstimationError } from "../src/chain/arc.js";
import { SealRegistry } from "../src/seal/principal.js";

describe("gas guard", () => {
  it("fails loudly instead of sending an under-gassed tx", async () => {
    const arc = new ArcClient("0x1da07c87501230e642cacb7ff8758f12fc4d52ed");
    vi.spyOn(arc.pub, "estimateContractGas").mockRejectedValue(new Error("Execution reverted"));
    await expect(
      arc.openMilestone("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d", "0x01", 0),
    ).rejects.toBeInstanceOf(GasEstimationError);
  });

  it("reads the sequence from the chain rather than assuming it", async () => {
    const arc = new ArcClient("0x1da07c87501230e642cacb7ff8758f12fc4d52ed");
    const spy = vi.spyOn(arc.pub, "readContract").mockResolvedValue(7n as never);
    await expect(arc.nextSequence("0x01")).resolves.toBe(7n);
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ functionName: "nextSequence" }));
  });
});

describe("seal client isolation", () => {
  it("hands each principal its own client instance", () => {
    const registry = new SealRegistry();
    const a = registry.tokenFor("0xAAA0000000000000000000000000000000000001");
    const b = registry.tokenFor("0xBBB0000000000000000000000000000000000002");
    const aAgain = registry.tokenFor("0xaaa0000000000000000000000000000000000001");
    expect(a).not.toBe(b);
    expect(a).toBe(aAgain);
  });
});

describe("eip712", () => {
  it("pins the domain and type definitions the contract verifies", () => {
    const domain = eip712Domain("0x1da07c87501230e642cacb7ff8758f12fc4d52ed");
    expect(domain).toEqual({
      name: "ArcMilestoneRegistry",
      version: "1",
      chainId: 5042002,
      verifyingContract: "0x1da07c87501230e642cacb7ff8758f12fc4d52ed",
    });
    const fields = ATTESTATION_TYPES.EventAttestation.map((f) => `${f.type} ${f.name}`).join(",");
    expect(ATTESTATION_TYPE_STRING).toBe(`EventAttestation(${fields})`);
  });
});
