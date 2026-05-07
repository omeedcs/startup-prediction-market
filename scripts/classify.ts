import { runClassifier } from "@/workers/classifier";
const r = await runClassifier();
console.log(JSON.stringify(r, null, 2));
process.exit(0);
