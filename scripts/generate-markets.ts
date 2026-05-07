import { runHeuristicGenerator } from "@/workers/heuristic-market-generator";
import { runAIProposer } from "@/workers/ai-market-proposer";

const heuristic = await runHeuristicGenerator({ maxCompanies: 4500 });
console.log("HEURISTIC:", JSON.stringify(heuristic, null, 2));
const ai = await runAIProposer();
console.log("CLAUDE:", JSON.stringify(ai, null, 2));
process.exit(0);
