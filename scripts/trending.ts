import { runTrendingUpdater } from "@/workers/trending-updater";
const r = await runTrendingUpdater();
console.log(JSON.stringify(r, null, 2));
process.exit(0);
