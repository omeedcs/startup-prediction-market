import { runFundingExtractor } from "@/workers/funding-extractor";
const r = await runFundingExtractor();
console.log(JSON.stringify(r, null, 2));
process.exit(0);
