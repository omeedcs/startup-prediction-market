import { runBetaListPoller } from "@/workers/betalist-poller";
const r = await runBetaListPoller();
console.log(JSON.stringify(r, null, 2));
process.exit(0);
