/**
 * The read path: one agreement, everything the protocol knows about it, with the graded settlement
 * read from the chain rather than assumed.
 */
import { AGREEMENTS, arcFor, bpsPercent, explorerAddress, explorerTx, usdc } from "../content/settled";
import { selectedNetwork } from "../lib/network-store";
import {
  blockOfTx,
  getAgreement,
  getEvents,
  getReceipt,
  HttpError,
  MissingServiceError,
  readSettlement,
  type ApiAgreement,
  type ApiEvents,
  type ApiReceipt,
  type Settlement,
} from "./app-record";

const escapeHtml = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const short = (value: string): string =>
  value.length <= 22 ? value : `${value.slice(0, 10)}…${value.slice(-6)}`;

const tx = (hash: string | null | undefined): string => {
  if (!hash) return `<span class="muted">none</span>`;
  return `<a class="field-link mono" href="${explorerTx(hash)}" target="_blank" rel="noreferrer" title="${escapeHtml(hash)}">${short(hash)}</a>`;
};

const addr = (value: string): string =>
  `<a class="field-link mono" href="${explorerAddress(value)}" target="_blank" rel="noreferrer" title="${escapeHtml(value)}">${short(value)}</a>`;

const field = (label: string, value: string, note?: string): string =>
  `<div class="field"><dt class="field-label">${escapeHtml(label)}</dt><dd class="field-value">${value}${
    note ? `<span class="field-note">${escapeHtml(note)}</span>` : ""
  }</dd></div>`;

const dateOf = (seconds: number | null | undefined): string =>
  seconds ? new Date(seconds * 1000).toISOString().slice(0, 16).replace("T", " ") + "Z" : "not set";

const card = (title: string, body: string, tag = ""): string =>
  `<div class="stage-card"><p class="stage-name">${escapeHtml(title)}${tag}</p>${body}</div>`;

/** Why no service answer arrived: no service is configured, it said no, or it never answered. */
export type ApiFailure = "unconfigured" | "missing" | "unreachable" | null;

/**
 * A 404 is the service saying it does not hold this agreement, and a build with no base for the
 * network has no service to ask. Only what is left over is an outage.
 */
export function apiFailure(error: unknown): ApiFailure {
  if (error === null || error === undefined) return null;
  if (error instanceof MissingServiceError) return "unconfigured";
  return error instanceof HttpError && error.status === 404 ? "missing" : "unreachable";
}

interface RecordView {
  id: string;
  api: ApiAgreement | null;
  /** Set when the service gave no agreement, so the notice names the reason instead of guessing. */
  apiFailure: ApiFailure;
  events: ApiEvents | null;
  receipt: ApiReceipt | null;
  settlement: Settlement | null;
  settlementNote: string;
}

function renderSettlement(view: RecordView): string {
  const amountUnits = view.api ? Math.round(Number(view.api.amounts[0] ?? "0") * 1_000_000) : null;
  if (!view.settlement) {
    return card(
      "Settlement",
      `<dl class="field-list">${field("Graded split", `<span class="muted">not re-read</span>`, view.settlementNote)}</dl>`,
    );
  }
  const released = Number(view.settlement.released);
  const refunded = Number(view.settlement.refunded);
  const bps = view.settlement.releaseBps;
  return card(
    "Settlement",
    `<div class="split-bar" aria-hidden="true"><i style="width:${bps / 100}%"></i><i style="width:${(10_000 - bps) / 100}%"></i></div>
     <div class="split-legend"><span>${usdc(released)} → payee (${bpsPercent(bps)})</span><span>${usdc(refunded)} → payer (${bpsPercent(10_000 - bps)})</span></div>
     <dl class="field-list">
       ${field("Settle tx", tx(view.settlement.txHash), `block ${view.settlement.blockNumber.toLocaleString("en-US")}`)}
       ${field("releaseBps", String(bps), amountUnits ? `of ${usdc(amountUnits)} escrow` : "inside the verifier's signature")}
       ${field("Verdict hash", `<span class="mono" title="${escapeHtml(view.settlement.verdictHash)}">${short(view.settlement.verdictHash)}</span>`, "commits the juror's reasoning")}
     </dl>`,
  );
}

function renderStages(view: RecordView): string {
  if (!view.api) return "";
  const stages = view.api.milestones
    .map((stage) => {
      const rows = [
        field("Evidence commitment", stage.evidenceHash ? `<span class="mono">${short(stage.evidenceHash)}</span>` : `<span class="muted">none</span>`, stage.evidenceHash ?? undefined),
        field("Expires", dateOf(stage.evidenceExpiresAt), "retention floor, enforced on chain"),
        field("Opened", tx(stage.openTx)),
        field("Submitted", tx(stage.submitTx)),
        field("Attestation", tx(stage.attestation?.txHash ?? null), stage.attestation ? `event ${short(stage.attestation.eventId)}` : undefined),
      ].join("");
      return `<div class="stage-card">
        <div class="stage-top"><span class="stage-name">Stage ${stage.id}</span><span class="stage-state">${escapeHtml(stage.state)}</span></div>
        <dl class="field-list">${rows}</dl>
      </div>`;
    })
    .join("");
  return `<div class="record-grid" style="margin-top:0">${stages}</div>`;
}

function renderEvents(view: RecordView): string {
  if (!view.events) return card("Event chain", `<p class="app-lede" style="font-size:0.8125rem;margin:0.6rem 0 0">The event history could not be read.</p>`);
  const rows = view.events.events
    .map(
      (event) => `<li class="event-row">
        <span class="event-seq">${String(event.eventSequence).padStart(2, "0")}</span>
        <span class="event-type">${escapeHtml(event.eventType)}</span>
        <span class="event-flag">${event.verification?.ok ? "linked" : "unverified"}</span>
      </li>`,
    )
    .join("");
  return card(
    "Event chain",
    `<ol class="event-list">${rows}</ol>`,
    ` · ${view.events.count} envelopes${view.events.verified ? " · chain verified" : ""}`,
  );
}

function renderReceipt(view: RecordView): string {
  if (!view.receipt) {
    return card("Receipt", `<dl class="field-list">${field("Receipt", `<span class="muted">none recorded</span>`, "the subscriber appends a receipt when a settlement event lands")}</dl>`);
  }
  const written = view.receipt.writeback;
  return card(
    "Receipt",
    `<dl class="field-list">
      ${field("Event", `<span class="mono">${short(view.receipt.eventId)}</span>`, "the last envelope in the chain")}
      ${field("Settled in", tx(view.receipt.txHash), `block ${view.receipt.blockNumber.toLocaleString("en-US")}`)}
      ${field(
        written?.storage?.startsWith("walrus") ? "Walrus blob" : "Record",
        written
          ? written.readUrl
            ? `<a class="field-link mono" href="${escapeHtml(written.readUrl)}" target="_blank" rel="noreferrer" title="${escapeHtml(written.blobId)}">${short(written.blobId)}</a>`
            : `<span class="mono">${escapeHtml(written.blobId)}</span>`
          : `<span class="muted">not written back</span>`,
        written
          ? `${written.storage ?? "storage path not recorded"} · retained to epoch ${written.endEpoch}`
          : "the storage write-back is failing on this deployment",
      )}
    </dl>`,
  );
}

function render(view: RecordView): string {
  const api = view.api;
  const stage = api?.milestones[0];
  const head = `<div class="record-head">
    <span class="stage-state">${escapeHtml(stage?.state ?? api?.status ?? "unknown")}</span>
    <span class="status-pill" data-state="live">read ${new Date().toISOString().slice(11, 19)}Z</span>
    <span class="demo-meta-id mono">${escapeHtml(view.id)}</span>
  </div>`;

  const parties = api
    ? card(
        "Parties",
        `<dl class="field-list">
          ${field("Payer", addr(api.client))}
          ${field("Payee", addr(api.contractor))}
          ${field("Verifier", addr(api.verifier), "the trusted oracle that signs settlements")}
        </dl>`,
      )
    : card(
        "Parties",
        `<dl class="field-list">${field("Registry", addr(arcFor(selectedNetwork()).registry || "not reported"), "no service record for this id; open the registry directly")}</dl>`,
      );

  const terms = api
    ? card(
        "Terms",
        `<dl class="field-list">
          ${field("Escrow", api.amounts.map((a) => usdc(Math.round(Number(a) * 1_000_000))).join(" · "))}
          ${field("Policy hash", `<span class="mono" title="${escapeHtml(api.policyHash)}">${short(api.policyHash)}</span>`, `v${api.policyVersion}`)}
          ${field("Registered", tx(api.tx?.register ?? null), new Date(api.createdAt).toISOString().slice(0, 16).replace("T", " ") + "Z")}
          ${field("Agreement end", dateOf(api.agreementEnd))}
          ${field("Seal policy", api.seal?.policyObjectId ? `<span class="mono">${short(api.seal.policyObjectId)}</span>` : `<span class="muted">not drafted here</span>`, "the object the key servers check")}
        </dl>`,
      )
    : "";

  const chain = arcFor(selectedNetwork()).chainName;
  const notice = view.api
    ? ""
    : view.apiFailure === "missing"
      ? `<p class="callout callout--outage"><span class="callout-tag">Not on this network</span>The ${escapeHtml(chain)} service answered but does not hold this agreement. An agreement settles on one network: if it was created on the other one, the switch above reads that service instead. Below is what this network's registry and the committed record provide, and the registry link opens it directly.</p>`
      : view.apiFailure === "unconfigured"
        ? `<p class="callout callout--outage"><span class="callout-tag">No service configured</span>This build has no ${escapeHtml(chain)} service to ask, so nothing here is a reading of one. Below is what the registry and the committed record provide, and the registry link opens it directly.</p>`
        : view.apiFailure === "unreachable"
          ? `<p class="callout callout--outage"><span class="callout-tag">Service unreachable</span>The ${escapeHtml(chain)} service did not answer at all, so nothing here is a reading of it. Showing what could be read from the registry, and the link to open it directly.</p>`
          : "";

  return `<div class="record">
    ${head}
    ${notice}
    <div class="record-grid">${parties}${terms}${renderSettlement(view)}${renderReceipt(view)}</div>
    <div class="record-grid">${renderStages(view)}</div>
    <div class="record-grid">${renderEvents(view)}</div>
  </div>`;
}

export function mountViewer(root: HTMLElement): void {
  const form = root.querySelector<HTMLFormElement>("[data-lookup]");
  const input = root.querySelector<HTMLInputElement>("#agreement-id");
  const out = root.querySelector<HTMLElement>("[data-viewer-out]");
  const status = root.querySelector<HTMLElement>("[data-viewer-status]");
  if (!out || !input) return;

  const setStatus = (text: string): void => {
    if (status) status.textContent = text;
  };

  const load = async (rawId: string): Promise<void> => {
    const id = rawId.trim();
    if (!/^0x[0-9a-fA-F]{64}$/.test(id)) {
      setStatus("An agreement id is a 32-byte hash: 0x followed by 64 hex characters.");
      return;
    }
    if (input.value !== id) input.value = id;
    const url = new URL(window.location.href);
    url.searchParams.set("id", id);
    window.history.replaceState({}, "", url);

    setStatus(`Reading ${short(id)}…`);
    out.innerHTML = `<p class="notice">Reading the registry…</p>`;

    const known = AGREEMENTS.find((agreement) => agreement.id.toLowerCase() === id.toLowerCase());
    let failure: ApiFailure = null;
    const api = await getAgreement(id).catch((error: unknown) => {
      failure = apiFailure(error);
      return null;
    });
    const events = await getEvents(id).catch(() => null);

    // A receipt is keyed by the event that opened the settlement, so try the attestation id first and
    // fall back through the envelope chain; the first one the service knows is the receipt.
    const candidates = [
      api?.milestones[0]?.attestation?.eventId,
      ...[...(events?.events ?? [])].reverse().map((event) => event.eventId),
    ].filter((value): value is string => typeof value === "string");
    let receipt: ApiReceipt | null = null;
    for (const candidate of candidates.slice(0, 4)) {
      receipt = await getReceipt(candidate).catch(() => null);
      if (receipt) break;
    }

    const fromBlock = api?.tx?.register ? await blockOfTx(api.tx.register) : (known?.registerBlock ?? null);
    let settlement: Settlement | null = null;
    let settlementNote = "the settlement log could not be read in a bounded range";
    if (fromBlock !== null) {
      settlement = await readSettlement(id, fromBlock);
      if (!settlement && known) {
        settlementNote = "the log read did not land; the fixture value is shown in the demo, not here";
      }
    }

    const view: RecordView = {
      id,
      api,
      apiFailure: failure,
      events,
      receipt,
      settlement,
      settlementNote,
    };

    out.innerHTML = render(view);
    const stage = api?.milestones[0];
    setStatus(
      api
        ? `${stage?.state ?? api.status} · ${api.amounts.length} stage${api.amounts.length === 1 ? "" : "s"} · read from the service${
            settlement ? ` and the StageReleased log at block ${settlement.blockNumber.toLocaleString("en-US")}` : ""
          }`
        : failure === "missing"
          ? `not on the ${arcFor(selectedNetwork()).chainName} service; showing what the registry and the committed record provide`
          : failure === "unconfigured"
            ? `no ${arcFor(selectedNetwork()).chainName} service is configured for this build; showing what the registry and the committed record provide`
            : "the service could not be reached; showing what the registry and the committed record provide",
    );
  };

  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    void load(input.value);
  });

  root.querySelectorAll<HTMLAnchorElement>("[data-example]").forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      void load(link.dataset.example ?? "");
    });
  });

  const initial = new URLSearchParams(window.location.search).get("id") ?? input.value;
  void load(initial);
}
