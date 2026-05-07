import { runEventTriggerPricer } from "@/workers/event-trigger-pricer";
const r = await runEventTriggerPricer(15);
console.log(JSON.stringify(r, null, 2));
process.exit(0);
