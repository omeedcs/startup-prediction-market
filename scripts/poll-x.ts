import { runXPoller } from "@/workers/x-poller";
const r = await runXPoller();
console.log(JSON.stringify(r, null, 2));
process.exit(0);
