/** The juror page's live details, read from /health or reported as unavailable. */
import { apiJson, type Health } from "../lib/api";

export async function mountJuror(shell: HTMLElement): Promise<void> {
  const state = shell.querySelector<HTMLElement>("[data-juror-state]");
  const model = shell.querySelector<HTMLElement>("[data-juror-model]");
  const prompt = shell.querySelector<HTMLElement>("[data-juror-prompt]");
  const note = shell.querySelector<HTMLElement>("[data-juror-note]");
  if (!state || !model || !prompt) return;

  try {
    const health = await apiJson<Health>("/health", undefined, 8_000);
    const juror = health.juror;
    const configured = Boolean(juror?.configured ?? juror?.model);
    state.textContent = configured ? "configured" : "not configured";
    state.dataset.tone = configured ? "live" : "warn";
    model.textContent = juror?.model ?? "no model reported";
    prompt.textContent = juror?.promptVersion ?? "not reported";
    if (note) {
      note.textContent = configured
        ? "Read from the service's health endpoint, which reports the model the next grade will use."
        : "The service reports no juror model, so a run would be refused rather than graded by a fallback.";
    }
  } catch {
    state.textContent = "unreachable";
    state.dataset.tone = "warn";
    model.textContent = "not read";
    prompt.textContent = "not read";
    if (note) note.textContent = "The service's health endpoint could not be reached, so nothing here is a guess about the model.";
  }
}
