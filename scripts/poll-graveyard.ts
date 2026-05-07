import { runGraveyardPoller } from "@/workers/graveyard-poller";
const r = await runGraveyardPoller();
console.log(JSON.stringify(r, null, 2));
process.exit(0);
