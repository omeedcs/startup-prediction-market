import { runTechCrunchPoller } from "@/workers/techcrunch-poller";
const r = await runTechCrunchPoller();
console.log(JSON.stringify(r, null, 2));
process.exit(0);
