/** Key handling for CI: read secrets from the environment, fail closed, never print a value. */
import { decodeSuiPrivateKey } from "@mysten/sui/cryptography";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { privateKeyToAccount } from "viem/accounts";
import { Refusal } from "./config.ts";

export type Hex = `0x${string}`;

export const REQUIRED_SECRETS = [
  "MAINSPRING_VERIFIER_KEY",
  "MAINSPRING_CONTRACTOR_KEY",
  "MAINSPRING_SUI_WRITER_KEY",
] as const;

/** Accepts the bech32 `suiprivkey1…` form the Sui CLI writes and a bare 0x hex secret key. */
export function suiKeypairFromSecret(secret: string): Ed25519Keypair {
  const value = secret.trim();
  if (value.startsWith("suiprivkey")) return Ed25519Keypair.fromSecretKey(decodeSuiPrivateKey(value).secretKey);
  if (!/^0x[0-9a-fA-F]{64}$/.test(value))
    throw new Refusal("bad_secret", "the Sui writer key is neither bech32 nor 32-byte hex");
  return Ed25519Keypair.fromSecretKey(value);
}

export interface RunKeys {
  verifier: { key: Hex; address: Hex };
  contractor: { key: Hex; address: Hex };
  sui: string;
}

/** A missing key is reported by name; nothing is attempted and no value is echoed. */
export function requireSecrets(env: NodeJS.ProcessEnv = process.env): RunKeys {
  const missing = REQUIRED_SECRETS.filter((name) => !env[name]?.trim());
  if (missing.length > 0) {
    throw new Refusal(
      "missing_secrets",
      `refusing to run without ${missing.join(", ")}; set them as repository secrets (see docs/AUTOMATED-VERIFIER.md)`,
    );
  }
  const verifierKey = env.MAINSPRING_VERIFIER_KEY?.trim() as Hex;
  const contractorKey = env.MAINSPRING_CONTRACTOR_KEY?.trim() as Hex;
  if (!/^0x[0-9a-fA-F]{64}$/.test(verifierKey))
    throw new Refusal("bad_secret", "MAINSPRING_VERIFIER_KEY is not a hex key");
  if (!/^0x[0-9a-fA-F]{64}$/.test(contractorKey)) {
    throw new Refusal("bad_secret", "MAINSPRING_CONTRACTOR_KEY is not a hex key");
  }
  return {
    verifier: { key: verifierKey, address: privateKeyToAccount(verifierKey).address },
    contractor: { key: contractorKey, address: privateKeyToAccount(contractorKey).address },
    sui: env.MAINSPRING_SUI_WRITER_KEY?.trim() as string,
  };
}
