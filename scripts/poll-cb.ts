import { runCBPoller } from "@/workers/cb-poller";
const r = await runCBPoller();
console.log(JSON.stringify(r, null, 2));
process.exit(0);
