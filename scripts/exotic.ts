import { runExoticGenerator } from "@/workers/exotic-markets";
const r = await runExoticGenerator();
console.log(JSON.stringify(r, null, 2));
process.exit(0);
