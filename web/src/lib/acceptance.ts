/**
 * The counterparty's signature, from the browser.
 *
 * The registry checks `msg.sender` against the agreement's payee, so the only honest way for a payee
 * to sign from this page is for their own wallet to send the transaction. This builds the calldata
 * and sends it; it never signs with a key the page does not have.
 *
 * `ACCEPT_SELECTOR` is keccak256("acceptAgreement(bytes32,bytes32)")[0..4]. It is pinned here rather
 * than computed at runtime because the page has no keccak implementation, and a test asserts it
 * against `cast sig` so a rename in the contract cannot silently make this button send nothing.
 */
import type { Eip1193Provider } from "./wallet";

export const ACCEPT_SELECTOR = "0x8dbe1a11";

const hex32 = (value: string): string => value.toLowerCase().replace(/^0x/, "").padStart(64, "0");

/** `acceptAgreement(agreementId, termsHash)` as calldata. Both arguments are bytes32. */
export function acceptanceCalldata(agreementId: string, termsHash: string): string {
  return `${ACCEPT_SELECTOR}${hex32(agreementId)}${hex32(termsHash)}`;
}

export interface SendAcceptanceArgs {
  provider: Eip1193Provider;
  from: string;
  registry: string;
  agreementId: string;
  termsHash: string;
}

/** Ask the payee's wallet to send the countersignature. Returns the transaction hash. */
export async function sendAcceptance(args: SendAcceptanceArgs): Promise<string> {
  const data = acceptanceCalldata(args.agreementId, args.termsHash);
  const hash = await args.provider.request({
    method: "eth_sendTransaction",
    params: [{ from: args.from, to: args.registry, data }],
  });
  if (typeof hash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(hash)) {
    throw new Error("the wallet did not return a transaction hash");
  }
  return hash;
}

/** The link a payer sends their counterparty: the agreement, opened on the signing panel. */
export function counterpartyLink(origin: string, base: string, agreementId: string): string {
  const root = base.replace(/\/+$/, "");
  return `${origin.replace(/\/+$/, "")}${root}/app/a/?id=${agreementId}&sign=1`;
}
