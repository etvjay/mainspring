/**
 * The wizard's prefill data. Every template is a real, specific agreement somebody could write, not
 * placeholder text: the point of the wizard is to show what a good clause and a good evidence rule
 * look like, and the visitor may edit every field afterwards.
 */

export type TemplateId = "service" | "milestone" | "freelance" | "blank";

export interface Template {
  id: TemplateId;
  name: string;
  blurb: string;
  bestFor: string;
  title: string;
  /** What the payee has to hand over, one item per line in the wizard. */
  requirements: string[];
  clause: string;
  amountUsdc: string;
  /** A starting example of the evidence itself, so the juror has something real to read. */
  evidence: string;
}

export const TEMPLATES: Template[] = [
  {
    id: "service",
    name: "Service delivery",
    blurb: "One deliverable, one payout. The juror grades how much of the brief was actually met.",
    bestFor: "A rebuild, a migration, a design pass: work with a clear finish line.",
    title: "Mobile checkout rebuild",
    amountUsdc: "0.02",
    clause:
      "The mobile checkout rebuild is complete when the page never scrolls sideways at 390px, the form is usable with one hand, and the largest content paint on a throttled 4G connection stays under 2.5 seconds on the five screens in scope: cart, address, payment, review and confirmation.",
    requirements: [
      "A link to the rebuilt page running on staging, reachable without a login",
      "One Lighthouse run on a throttled 4G profile, with the largest content paint figure",
      "One screenshot per screen at 390px wide, five in total",
      "A note naming any viewport where a screen still overflows, and by how much",
    ],
    evidence:
      "Deployed to staging at staging.example.com/checkout. On a throttled 4G profile the largest content paint measures 2.1s. The form fits one-handed at 390px. I checked all five screens, cart, address, payment, review and confirmation, and none scroll sideways. One gap: on a 320px viewport the order summary overflows by about six pixels, and I left it because that width is below the brief's 390px target.",
  },
  {
    id: "milestone",
    name: "Milestone based",
    blurb: "A project with checkpoints. The demo settles one checkpoint per run, starting with the first.",
    bestFor: "Work that lands in pieces, where each piece is worth paying for.",
    title: "Onboarding email sequence, first checkpoint",
    amountUsdc: "0.02",
    clause:
      "Checkpoint one of the onboarding email sequence is complete when the copy for all five emails has been signed off in writing and the sequence has been sent from staging to a test list of three addresses, with a screenshot of each message that arrived. The voice is plain and warm, each email asks for one action, and none of them is longer than 150 words.",
    requirements: [
      "A link to the copy document for all five emails, with the sign-off visible",
      "One screenshot of each email as it arrived in the test inbox, five in total",
      "The delivery report from the staging send, showing three addresses",
      "A count of words per email, so the 150 word limit is checkable",
    ],
    evidence:
      "Copy is signed off in the shared doc at docs.example.com/onboarding-copy, comments resolved on all five emails. Staging sent the sequence to three test addresses at 09:12 and the delivery report shows nine of nine delivered. Screenshots of each message are in the folder linked in the doc. Word counts are 118, 131, 96, 142 and 124. The second email still asks the reader to do two things, confirming the address and then picking a plan, which I would fix before launch.",
  },
  {
    id: "freelance",
    name: "Freelance task",
    blurb: "A small, well described piece of work sold on its own merits.",
    bestFor: "An illustration set, a landing page, a one-off analysis.",
    title: "Quarterly brand illustration set",
    amountUsdc: "0.05",
    clause:
      "The quarterly illustration set is complete when six illustrations exist in the brand palette, each delivered as an SVG and a 2x PNG, drawn for the four use cases named in the brief: a welcome screen, an empty state, a payment confirmation and an error page. Line weight and corner radius match the existing icon set.",
    requirements: [
      "Six SVG files and six 2x PNG files, in one folder the payer can open",
      "A short note mapping each illustration to the use case it serves",
      "A side-by-side image showing the new illustrations next to the existing icon set",
    ],
    evidence:
      "Six illustrations are in the folder at drive.example.com/brand-q3, each as SVG and 2x PNG. The mapping note is inside the folder: welcome, empty state, payment confirmation and error page, with two extras for the referral flow. The side-by-side shows matching line weight; the corner radius on the empty state illustration is 8px where the icon set uses 10px, which I have flagged rather than fixed.",
  },
  {
    id: "blank",
    name: "Blank agreement",
    blurb: "Start from nothing and write the clause yourself.",
    bestFor: "Anything the three templates do not describe.",
    title: "",
    amountUsdc: "0.02",
    clause: "",
    requirements: ["What the payee must hand over for this to count as done"],
    evidence: "",
  },
];

export const templateById = (id: TemplateId): Template =>
  TEMPLATES.find((template) => template.id === id) ?? (TEMPLATES[3] as Template);
