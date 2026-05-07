import { runBlueskyPoller } from "@/workers/bluesky-poller";
const r = await runBlueskyPoller();
console.log(JSON.stringify(r, null, 2));
process.exit(0);
