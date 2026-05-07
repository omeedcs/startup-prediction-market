import { runYCPoller } from "@/workers/yc-poller";
const r = await runYCPoller();
console.log(JSON.stringify(r, null, 2));
process.exit(0);
