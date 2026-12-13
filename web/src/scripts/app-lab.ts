/**
 * The write-path lab: read the live service, and optionally send the one draft request a party token
 * unlocks. Everything else is a request preview, because this build holds no key and must not fake a
 * write it cannot make.
 */
import { AGREEMENTS, apiBaseFor } from "../content/settled";
import { selectedNetwork } from "../lib/network-store";
import { getHealth, jsonFetch } from "./app-record";

const row = (label: string, value: string, tone: "" | "ok" | "bad" = ""): HTMLElement => {
  const line = document.createElement("span");
  const key = document.createElement("b");
  key.textContent = label;
  line.append(key);
  const text = document.createElement("span");
  if (tone) text.className = tone;
  text.textContent = value;
  line.append(text);
  return line;
};

export function mountLab(root: HTMLElement): void {
  const apiBase = (): string => {
    const base = apiBaseFor(selectedNetwork());
    if (!base) throw new Error(`no ${selectedNetwork()} service is configured`);
    return base;
  };
  const preflightButton = root.querySelector<HTMLButtonElement>("[data-preflight]");
  const preflightOut = root.querySelector<HTMLElement>("[data-preflight-out]");
  const form = root.querySelector<HTMLFormElement>("[data-draft]");
  const tokenInput = form?.querySelector<HTMLInputElement>("input[name=token]");
  const clauseInput = form?.querySelector<HTMLInputElement>("input[name=clause]");
  const sendButton = root.querySelector<HTMLButtonElement>("[data-draft-send]");
  const draftOut = root.querySelector<HTMLElement>("[data-draft-out]");

  const preflight = async (): Promise<void> => {
    if (!preflightOut) return;
    preflightOut.replaceChildren(row("", "reading…"));
    const health = await getHealth().catch((error: unknown) => error);
    const clock = await jsonFetch<Record<string, unknown>>(`${apiBase()}/api/walrus/clock`).catch(
      () => null,
    );

    preflightOut.replaceChildren();
    if (!(health instanceof Object) || "message" in health) {
      preflightOut.append(
        row("service", `unreachable: ${(health as Error).message ?? "no answer"}`, "bad"),
        row("endpoint", apiBase()),
      );
      return;
    }

    const h = health as Awaited<ReturnType<typeof getHealth>>;
    preflightOut.append(
      row("service", h.ok ? "ok" : "reporting not ok", h.ok ? "ok" : "bad"),
      row("chain", String(h.chainId)),
      row("registry", h.registry),
      row("compiler", h.compiler?.model ?? h.compiler?.id ?? "none"),
      row("juror", h.juror?.configured ? (h.juror.model ?? "configured") : "not configured"),
      row("wallet", `SUI ${h.wallet?.sui?.sui ?? "?"} · WAL ${h.wallet?.wal?.wal ?? "?"}`),
    );

    const subscriber = h.subscriber;
    if (subscriber) {
      preflightOut.append(
        row("receipts", `${subscriber.receipts} written · ${subscriber.pendingWritebacks} pending`),
        row(
          "storage error",
          subscriber.lastError
            ? `${subscriber.lastError} (${subscriber.errors} errors total)`
            : "none reported",
          subscriber.lastError ? "bad" : "ok",
        ),
      );
    }

    if (clock) {
      const epoch = clock.epoch;
      const endMs = Number(clock.epochEndMs ?? 0);
      const ceiling = clock.maxRetentionEndEpoch;
      preflightOut.append(
        row(
          "walrus epoch",
          `${typeof epoch === "number" || typeof epoch === "string" ? String(epoch) : "?"}` +
            (endMs ? ` · ends ${new Date(endMs).toISOString().slice(0, 16).replace("T", " ")}Z` : "") +
            (typeof ceiling === "number" ? ` · retention ceiling ${ceiling}` : ""),
        ),
      );
    }

    preflightOut.append(
      row("endpoint", apiBase()),
      row("read at", new Date().toISOString().slice(11, 19) + "Z"),
    );
  };

  preflightButton?.addEventListener("click", () => void preflight());

  const syncSend = (): void => {
    if (!sendButton || !tokenInput) return;
    sendButton.disabled = tokenInput.value.trim().length === 0;
  };
  tokenInput?.addEventListener("input", syncSend);
  syncSend();

  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!draftOut) return;
    const token = tokenInput?.value.trim() ?? "";
    const clause = clauseInput?.value.trim() ?? "";
    if (!token) {
      draftOut.replaceChildren(row("", "paste a party token to send", "bad"));
      return;
    }
    const reference = AGREEMENTS[0];
    if (!reference) return;
    draftOut.replaceChildren(row("", "sending the draft…"));

    const body = {
      title: "Checkout rebuild, stage 1",
      amounts: ["0.01"],
      contractor: reference.payee,
      verifier: reference.verifier,
      payer: reference.payer,
      termEpochs: 1,
      agreementEndDays: 10,
      agreement: clause,
    };

    void jsonFetch<Record<string, unknown>>(
      `${apiBase()}/api/agreements/draft`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-token": token },
        body: JSON.stringify(body),
      },
      20000,
    )
      .then((response) => {
        draftOut.replaceChildren(
          row("service", "accepted the draft", "ok"),
          row("agreement", String(response.agreementId ?? "not set")),
          row("policy hash", String(response.policyHash ?? "not set")),
          row(
            "seal policy",
            String((response.seal as { policyObjectId?: string } | undefined)?.policyObjectId ?? "not set"),
          ),
          row("next", "the payer signs the registration payload in their own wallet"),
        );
      })
      .catch((error: unknown) => {
        draftOut.replaceChildren(
          row("service", "refused the draft", "bad"),
          row("reason", error instanceof Error ? error.message : String(error)),
          row("note", "a refusal is a correct outcome; nothing was written"),
        );
      });
  });
}
