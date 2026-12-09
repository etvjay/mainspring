// Durable JSON state + an in-process event bus for SSE.
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { DATA_DIR } from "./config.mjs";

const FILE = join(DATA_DIR, "state.json");

const EMPTY = () => ({
  agreements: {},
  events: [],          // append-only event chain (one entry per Arc execution receipt)
  processedEventIds: [],
  cursors: { sui: null, arc: null },
  seals: {},
});

let state = EMPTY();

export function load() {
  mkdirSync(DATA_DIR, { recursive: true });
  if (existsSync(FILE)) state = { ...EMPTY(), ...JSON.parse(readFileSync(FILE, "utf8")) };
  return state;
}

export function save() {
  mkdirSync(DATA_DIR, { recursive: true });
  const tmp = FILE + ".tmp";
  writeFileSync(tmp, JSON.stringify(state, null, 2));
  renameSync(tmp, FILE);
}

export const bus = new EventEmitter();
bus.setMaxListeners(200);

export function data() {
  return state;
}

export function getAgreement(id) {
  const a = state.agreements[id];
  if (!a) throw Object.assign(new Error("agreement not found"), { status: 404 });
  return a;
}

export function putAgreement(id, value) {
  state.agreements[id] = value;
  save();
  bus.emit("agreement", { id, ...summary(value) });
  return value;
}

export function summary(a) {
  return {
    agreementId: a.agreementId,
    client: a.client,
    contractor: a.contractor,
    verifier: a.verifier,
    milestoneCount: a.milestoneCount,
    termEpochs: a.termEpochs,
    agreementEnd: a.agreementEnd,
    status: a.status,
    milestones: a.milestones.map((m) => ({ id: m.id, state: m.state, evidenceHash: m.evidenceHash ?? null })),
  };
}

/** Append-only receipt chain. Idempotent on the Arc eventId — this is the only writer path. */
export function appendReceipt(receipt) {
  if (state.processedEventIds.includes(receipt.eventId)) return { applied: false, index: state.events.findIndex((e) => e.eventId === receipt.eventId) };
  state.processedEventIds.push(receipt.eventId);
  state.events.push({ ...receipt, prev: state.events.at(-1)?.eventId ?? null, appendedAt: new Date().toISOString() });
  save();
  bus.emit("receipt", receipt);
  return { applied: true, index: state.events.length - 1 };
}

export function reset() {
  state = EMPTY();
  save();
}
