#!/usr/bin/env node
/**
 * Swap SUI for WAL on the Walrus writer, which is the only funding step that is not obvious.
 *
 *   node backend/scripts/fund-writer.mjs 0.2                        # from a repo checkout
 *   docker compose -f deploy/docker-compose.prod.yml exec api \
 *     node ops/fund-writer.mjs 0.2                                  # inside a deployment
 *   SUI_KEY_FILE=/run/secrets/sui.key node backend/scripts/fund-writer.mjs
 *
 * Why a script: `wal_exchange::exchange_all_for_wal` returns a Coin<WAL> that has to be transferred back to
 * the sender or the PTB fails resolution with UnusedValueWithoutDrop, and the `Exchange` object is
 * non-generic — passing a type argument gives VMVerificationOrDeserializationError. Both mistakes cost time;
 * this is the call that works.
 *
 * It lives under backend/ so `@mysten/sui` resolves from the backend's dependencies; the image carries a
 * copy at ops/fund-writer.mjs.
 */
import { readFileSync } from "node:fs";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Transaction } from "@mysten/sui/transactions";

const EXCHANGE_PACKAGE = "0x82593828ed3fcb8c6a235eac9abd0adbe9c5f9bbffa9b1e7a45cdd884481ef9f";
const EXCHANGE_OBJECT = "0xf4d164ea2def5fe07dc573992a029e010dba09b1a8dcbc44c5c2e79567f39073";
const WAL_COIN_TYPE = "0x8270feb7375eee355e64fdb69c50abb6b5f9393a722883c1cf45f8e26048810a::wal::WAL";

const sui = Number(process.argv[2] ?? "0.1");
if (!Number.isFinite(sui) || sui <= 0) {
  console.error("usage: node deploy/scripts/fund-writer.mjs <sui-to-spend>");
  process.exit(2);
}

const keyFile = process.env.SUI_KEY_FILE;
if (!keyFile) {
  console.error("set SUI_KEY_FILE to the writer key file");
  process.exit(2);
}

const keypair = Ed25519Keypair.fromSecretKey(readFileSync(keyFile, "utf8").trim());
const address = keypair.getPublicKey().toSuiAddress();
const client = new SuiGrpcClient({
  network: "testnet",
  baseUrl: process.env.SUI_RPC ?? "https://fullnode.testnet.sui.io:443",
});

const balances = async () => {
  const suiBalance = await client.getBalance({ owner: address, coinType: "0x2::sui::SUI" });
  const walBalance = await client.getBalance({ owner: address, coinType: WAL_COIN_TYPE });
  return { sui: suiBalance.balance.balance, wal: walBalance.balance.balance };
};

const before = await balances();
console.log(JSON.stringify({ writer: address, before }));

const tx = new Transaction();
const [payment] = tx.splitCoins(tx.gas, [BigInt(Math.round(sui * 1e9))]);
const [wal] = tx.moveCall({
  target: `${EXCHANGE_PACKAGE}::wal_exchange::exchange_all_for_wal`,
  arguments: [tx.object(EXCHANGE_OBJECT), payment],
});
tx.transferObjects([wal], address);
tx.setSender(address);

const result = await client.signAndExecuteTransaction({ signer: keypair, transaction: tx });
const digest = result.digest ?? result.Transaction?.digest ?? result.$kind?.digest ?? "(digest unavailable)";
const status = result.effects?.status?.status ?? result.Transaction?.status ?? "submitted";
console.log(JSON.stringify({ digest, status }));
await new Promise((resolve) => setTimeout(resolve, 4_000));
console.log(JSON.stringify({ writer: address, after: await balances() }));
