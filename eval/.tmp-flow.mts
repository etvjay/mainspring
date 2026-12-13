import { loadContext } from "./src/context.ts";
import { runFlow } from "./src/e2e.ts";
const ctx = loadContext(process.cwd(), { skipE2e: false, skipBrowser: true });
const flow = await runFlow(ctx);
console.log(JSON.stringify({ ran: flow.ran, err: flow.error?.slice(0,300), agreement: flow.agreementId, acceptTx: flow.acceptTx, stages: flow.stages.map(s=>({stage:s.stage, before:s.stateBefore, afterOpen:s.stateAfterOpen, afterSubmit:s.stateAfterSubmit, afterAttest:s.stateAfterAttest})), negatives: flow.negatives.map(n=>`${n.name}:${n.passed}`), upload: flow.upload && {blobId: flow.upload.blobId, agg: flow.upload.aggregatorOk}, receipts: flow.receipts.length, writeback: Boolean(flow.writeback) }, null, 1));
