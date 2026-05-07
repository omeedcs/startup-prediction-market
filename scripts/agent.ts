import { runLiveAgent } from "@/workers/live-agent";
const r = await runLiveAgent();
console.log(JSON.stringify(r, null, 2));
process.exit(0);
