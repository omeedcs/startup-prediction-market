import { runWebsiteEnricher } from "@/workers/website-enricher";
const r = await runWebsiteEnricher();
console.log(JSON.stringify(r, null, 2));
process.exit(0);
