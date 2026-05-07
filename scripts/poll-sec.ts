import { runSECEdgarPoller } from "@/workers/sec-edgar-poller";
const r = await runSECEdgarPoller();
console.log(JSON.stringify(r, null, 2));
process.exit(0);
