/**
 * The wizard as a state machine, with no DOM in it.
 *
 * The form is the product here, so the rules live in one testable place: which step comes next, what
 * makes a step complete, and exactly what text a run will send. The UI only renders this state.
 */
import { type Template, type TemplateId, templateById } from "../content/templates";

export const WIZARD_STEPS = [
  { id: "kind", label: "Kind", title: "Choose the kind of agreement" },
  { id: "parties", label: "Parties", title: "Who pays and who is paid" },
  { id: "clause", label: "Clause", title: "Write the clause" },
  { id: "evidence", label: "Evidence", title: "Set the evidence rule" },
  { id: "escrow", label: "Escrow", title: "Set the escrow and the deadline" },
  { id: "review", label: "Review", title: "Read it back, then run it" },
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

export function initialWizard(options: { templateId?: TemplateId; payer?: string; dueDate?: string } = {}): WizardState {
  const template = templateById(options.templateId ?? "service");
  return {
    step: "kind",
    furthest: 0,
    data: dataFromTemplate(template, {
      ...(options.payer ? { payer: options.payer } : {}),
      ...(options.dueDate ? { dueDate: options.dueDate } : {}),
    }),
  };
}

export function validateStep(step: WizardStepId, data: WizardData): string[] {
  const problems: string[] = [];
  switch (step) {
    case "kind":
      if (!data.templateId) problems.push("Choose a template to start from.");
      break;
    case "parties": {
      if (!data.payer.trim()) problems.push("Enter the paying address.");
      else if (!isAddress(data.payer)) problems.push("The paying address must be 0x followed by 40 hex characters.");
      if (!data.payee.trim()) problems.push("Enter the paid address.");
      else if (!isAddress(data.payee)) problems.push("The paid address must be 0x followed by 40 hex characters.");
      if (isAddress(data.payer) && isAddress(data.payee) && data.payer.toLowerCase() === data.payee.toLowerCase()) {
        problems.push("The payer and the payee cannot be the same address.");
      }
      break;
    }
    case "clause":
      if (data.title.trim().length < 3) problems.push("Give the agreement a title of at least three characters.");
      if (data.clause.trim().length < 40) {
        problems.push("Write at least a sentence for the clause. The juror cannot grade a fragment.");
      }
      if (composedClause(data).length > MAX_CLAUSE_CHARS) {
        problems.push(`The clause and the evidence rule together must stay under ${MAX_CLAUSE_CHARS} characters.`);
      }
      break;
    case "evidence":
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

/** Changing the template replaces the clause, the rule, the evidence and the amount, and keeps the parties. */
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
}

/** Exactly the body `POST /api/demo/run` takes. The API re-validates all of it. */
export function runPayload(data: WizardData): RunPayload {
  return {
    clause: composedClause(data),
    evidence: data.evidence.trim(),
    releaseAmountUsdc: Number(Number(data.amountUsdc).toFixed(6)),
  };
}

/** A one line description of where the wizard stands, for the top bar. */
export function progressLabel(state: WizardState): string {
  const index = stepIndex(state.step);
  return `Step ${index + 1} of ${WIZARD_STEPS.length}`;
}
