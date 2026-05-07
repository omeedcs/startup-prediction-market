import { runPriceUpdater } from "@/workers/price-updater";
const r = await runPriceUpdater();
console.log(JSON.stringify(r, null, 2));
process.exit(0);
