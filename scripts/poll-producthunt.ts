import { runProductHuntPoller } from "@/workers/producthunt-poller";
const r = await runProductHuntPoller();
console.log(JSON.stringify(r, null, 2));
process.exit(0);
