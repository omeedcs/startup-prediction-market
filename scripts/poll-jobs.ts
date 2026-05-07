import { runJobsPoller } from "@/workers/jobs-poller";
const r = await runJobsPoller();
console.log(JSON.stringify(r, null, 2));
process.exit(0);
