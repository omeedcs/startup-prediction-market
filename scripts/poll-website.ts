import { runWebsiteMonitor } from "@/workers/website-monitor";
import { runEventTriggerPricer } from "@/workers/event-trigger-pricer";

const monitor = await runWebsiteMonitor();
console.log("MONITOR:", JSON.stringify(monitor, null, 2));
if (monitor.changed > 0) {
  const r = await runEventTriggerPricer(60);
  console.log("REPRICER:", JSON.stringify(r, null, 2));
}
process.exit(0);
