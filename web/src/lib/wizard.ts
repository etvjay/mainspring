/**
 * The wizard as a state machine, with no DOM in it.
 *
 * The order is the owner's: write the agreement first, name the parties second, then the money. There
 * is no "kind" step: a template is a starting point inside step one, never something the flow demands
 * before it will accept a blank agreement.
 *
 * The form is the product here, so the rules live in one testable place: which step comes next, what
 * makes a step complete, and exactly what text a run will send. The UI only renders this state.
 */
import { type Template, type TemplateId, templateById } from "../content/templates";
import { NETWORKS, type NetworkName } from "../content/networks";

export const WIZARD_STEPS = [
  { id: "agreement", label: "Agreement", title: "Write the agreement" },
  { id: "parties", label: "Parties", title: "Who pays and who is paid" },
  { id: "proof", label: "Proof", title: "The proof this run will grade" },
  { id: "escrow", label: "Escrow", title: "Set the escrow and the deadline" },
  { id: "review", label: "Register", title: "Read it back, then register" },
] as const;

export type WizardStepId = (typeof WIZARD_STEPS)[number]["id"];

export interface WizardData {
  templateId: TemplateId;
  title: string;
  payer: string;
  payee: string;
  clause: string;
  requirements: string[];
  evidence: string;
  amountUsdc: string;
  dueDate: string;
}

export interface WizardState {
  step: WizardStepId;
  data: WizardData;
  /** The furthest step reached, so a completed step can be revisited without skipping ahead. */
  furthest: number;
}

/** The API caps a single demo run at 0.05 USDC; the wizard refuses more before the request is made. */
export const MAX_AMOUNT_USDC = 0.05;
/** `POST /api/demo/run` refuses a clause over 2000 characters. */
export const MAX_CLAUSE_CHARS = 2_000;
export const MIN_EVIDENCE_CHARS = 5;
/** A clause this short cannot be graded; it is a fragment, not an agreement. */
export const MIN_CLAUSE_CHARS = 40;

export const stepIndex = (id: WizardStepId): number => WIZARD_STEPS.findIndex((step) => step.id === id);

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export const isAddress = (value: string): boolean => ADDRESS.test(value.trim());

/** Today plus `days`, as the yyyy-mm-dd a date input wants. */
export function dateIn(days: number, from = new Date()): string {
  const date = new Date(from.getTime());
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function dataFromTemplate(template: Template, base?: Partial<WizardData>): WizardData {
  return {
    templateId: template.id,
    title: template.title,
    payer: base?.payer ?? "",
    payee: base?.payee ?? "",
    clause: template.clause,
    requirements: [...template.requirements],
    evidence: template.evidence,
    amountUsdc: template.amountUsdc,
    dueDate: base?.dueDate ?? dateIn(14),
  };
}

/**
 * A blank agreement is the default. The wizard starts on an empty clause, not on somebody else's
 * example: the owner's model is that you write the agreement (or paste your own), and a template is
 * only ever a shortcut you choose.
 */
export function initialWizard(options: { templateId?: TemplateId; payer?: string; dueDate?: string } = {}): WizardState {
  const template = templateById(options.templateId ?? "blank");
  return {
    step: "agreement",
    furthest: 0,
    data: dataFromTemplate(template, {
      ...(options.payer ? { payer: options.payer } : {}),
      ...(options.dueDate ? { dueDate: options.dueDate } : {}),
    }),
  };
}

/**
 * The title a pasted agreement carries: its first non-empty line, when that line is short enough to
 * be a title. Nothing is invented; when there is no usable first line the title stays as it was.
 */
export function pastedTitle(text: string): string {
  const first = text
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!first) return "";
  if (first.length < 3 || first.length > 120) return "";
  // A heading marker ("# Terms") is markup, not part of the words the parties wrote.
  return first.replace(/^#+\s*/, "").replace(/[.:;]$/, "").trim();
}

/**
 * Paste an agreement both parties already wrote. Their words are kept verbatim: the only edits are
 * the ones a textarea cannot hold (a trailing newline and surrounding blank lines).
 */
export function applyPaste(state: WizardState, pasted: string): WizardState {
  const clause = pasted.replace(/\r\n/g, "\n").replace(/^\s*\n+/, "").trimEnd();
  const title = state.data.title.trim().length > 0 ? state.data.title : pastedTitle(pasted);
  return { ...state, data: { ...state.data, clause, title, templateId: "blank" } };
}

export function validateStep(step: WizardStepId, data: WizardData): string[] {
  const problems: string[] = [];
  switch (step) {
    case "agreement":
      if (data.title.trim().length < 3) problems.push("Give the agreement a title of at least three characters.");
      if (data.clause.trim().length < MIN_CLAUSE_CHARS) {
        problems.push("Write the agreement in your own words, or paste one you already wrote. The juror cannot grade a fragment.");
      }
      if (composedClause(data).length > MAX_CLAUSE_CHARS) {
        problems.push(`The agreement and the evidence rule together must stay under ${MAX_CLAUSE_CHARS} characters.`);
      }
      break;
    case "parties": {
      if (!data.payer.trim()) problems.push("Enter the paying address.");
      else if (!isAddress(data.payer)) problems.push("The paying address must be 0x followed by 40 hex characters.");
      if (!data.payee.trim()) problems.push("Enter the counterparty address.");
      else if (!isAddress(data.payee)) {
        problems.push("The counterparty address must be 0x followed by 40 hex characters.");
      }
      if (isAddress(data.payer) && isAddress(data.payee) && data.payer.toLowerCase() === data.payee.toLowerCase()) {
        problems.push("The payer and the counterparty cannot be the same address.");
      }
      break;
    }
    case "proof":
      if (data.requirements.filter((item) => item.trim().length > 0).length === 0) {
        problems.push("Name at least one thing the payee has to hand over.");
      }
      if (data.evidence.trim().length < MIN_EVIDENCE_CHARS) {
        problems.push("Paste or write the evidence this run should grade. It needs at least five characters.");
      }
      break;
    case "escrow": {
      const amount = Number(data.amountUsdc);
      if (!Number.isFinite(amount) || amount <= 0) problems.push("Enter an amount above zero.");
      else if (amount > MAX_AMOUNT_USDC) {
        problems.push(`A testnet run escrows at most ${MAX_AMOUNT_USDC} USDC.`);
      } else if (Number(data.amountUsdc) !== Number(Number(data.amountUsdc).toFixed(6))) {
        problems.push("USDC has six decimals. Trim the amount.");
      }
      if (!data.dueDate) problems.push("Pick a due date.");
      else if (data.dueDate < dateIn(0)) problems.push("The due date cannot be in the past.");
      break;
    }
    case "review":
      for (const id of WIZARD_STEPS.map((entry) => entry.id)) {
        if (id === "review") continue;
        problems.push(...validateStep(id, data));
      }
      break;
  }
  return problems;
}

export function isStepComplete(step: WizardStepId, data: WizardData): boolean {
  return validateStep(step, data).length === 0;
}

/** Move forward only when the current step is complete; otherwise the state is unchanged. */
export function next(state: WizardState): WizardState {
  const index = stepIndex(state.step);
  if (!isStepComplete(state.step, state.data)) return state;
  const target = Math.min(index + 1, WIZARD_STEPS.length - 1);
  return {
    ...state,
    step: (WIZARD_STEPS[target] as { id: WizardStepId }).id,
    furthest: Math.max(state.furthest, target),
  };
}

export function back(state: WizardState): WizardState {
  const index = stepIndex(state.step);
  if (index === 0) return state;
  return { ...state, step: (WIZARD_STEPS[index - 1] as { id: WizardStepId }).id };
}

/** Jump to a step already reached. A step ahead of the furthest visited is refused. */
export function goTo(state: WizardState, id: WizardStepId): WizardState {
  const index = stepIndex(id);
  if (index < 0 || index > state.furthest) return state;
  return { ...state, step: id };
}

/** Changing the example replaces the clause, the rule, the evidence and the amount, and keeps the parties. */
export function withTemplate(state: WizardState, templateId: TemplateId): WizardState {
  const template = templateById(templateId);
  return {
    ...state,
    data: dataFromTemplate(template, {
      payer: state.data.payer,
      payee: state.data.payee,
      dueDate: state.data.dueDate,
    }),
  };
}

export function setField<K extends keyof WizardData>(state: WizardState, key: K, value: WizardData[K]): WizardState {
  return { ...state, data: { ...state.data, [key]: value } };
}

export function setRequirement(state: WizardState, index: number, value: string): WizardState {
  const requirements = state.data.requirements.map((item, i) => (i === index ? value : item));
  return { ...state, data: { ...state.data, requirements } };
}

export function addRequirement(state: WizardState): WizardState {
  return { ...state, data: { ...state.data, requirements: [...state.data.requirements, ""] } };
}

export function removeRequirement(state: WizardState, index: number): WizardState {
  const requirements = state.data.requirements.filter((_, i) => i !== index);
  return { ...state, data: { ...state.data, requirements: requirements.length > 0 ? requirements : [""] } };
}

/**
 * What the juror reads as the agreement: the title, the clause, the evidence rule and the stated
 * deadline. The evidence rule has to be inside this text, or the juror would grade against a rule the
 * agreement never stated.
 */
export function composedClause(data: WizardData): string {
  const requirements = data.requirements
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .map((item) => `- ${item}`)
    .join("\n");
  const parts = [
    data.title.trim(),
    data.clause.trim(),
    requirements ? `What the payee must submit:\n${requirements}` : "",
    data.dueDate ? `The stated deadline is ${data.dueDate}.` : "",
  ];
  return parts.filter((part) => part.length > 0).join("\n\n");
}

export interface RunPayload {
  clause: string;
  evidence: string;
  releaseAmountUsdc: number;
  /** The counterparty the agreement names. Absent means the demo party plays the counterparty. */
  payee?: string;
  /**
   * True for a live agreement: register and fund, then stop until the counterparty signs. False when
   * the demo party plays the counterparty and the run completes in one go.
   */
  awaitSignature: boolean;
}

/** Exactly the body `POST /api/demo/run` takes. The API re-validates all of it. */
export function runPayload(data: WizardData, options: { awaitSignature: boolean }): RunPayload {
  return {
    clause: composedClause(data),
    evidence: data.evidence.trim(),
    releaseAmountUsdc: Number(Number(data.amountUsdc).toFixed(6)),
    ...(options.awaitSignature && isAddress(data.payee) ? { payee: data.payee.trim() } : {}),
    awaitSignature: options.awaitSignature,
  };
}

/** A one line description of where the wizard stands, for the top bar. */
export function progressLabel(state: WizardState): string {
  const index = stepIndex(state.step);
  return `Step ${index + 1} of ${WIZARD_STEPS.length}`;
}

export interface DraftBody {
  network: NetworkName;
  title: string;
  payer: string;
  contractor: string;
  verifier: string;
  amounts: string[];
  termEpochs: number;
  agreementEndDays: number;
  releaseOnApproval: boolean;
}

/**
 * Exactly the body `POST /api/agreements/draft` takes.
 *
 * The verifier is not the visitor's to choose: the registry accepts one signature and it must come
 * from the key the deployment holds, so the address travels with the network. Every address goes out
 * lowercase, the form the service's own validation and the registry both read the same way.
 */
export function draftBody(
  data: WizardData,
  options: { network: NetworkName; payer: string; termEpochs: number; agreementEndDays: number },
): DraftBody {
  return {
    network: options.network,
    title: data.title,
    payer: options.payer.trim().toLowerCase(),
    contractor: data.payee.trim().toLowerCase(),
    verifier: NETWORKS[options.network].verifier.toLowerCase(),
    amounts: [data.amountUsdc],
    termEpochs: options.termEpochs,
    agreementEndDays: options.agreementEndDays,
    releaseOnApproval: true,
  };
}
