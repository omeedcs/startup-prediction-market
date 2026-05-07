import { runRedditPoller } from "@/workers/reddit-poller";
const r = await runRedditPoller();
console.log(JSON.stringify(r, null, 2));
process.exit(0);
