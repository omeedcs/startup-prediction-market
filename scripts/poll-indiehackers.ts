import { runIndieHackersPoller } from "@/workers/indiehackers-poller";
const r = await runIndieHackersPoller();
console.log(JSON.stringify(r, null, 2));
process.exit(0);
