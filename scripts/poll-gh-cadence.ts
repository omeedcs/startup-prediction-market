import { runGitHubCadencePoller } from "@/workers/github-cadence-poller";
const r = await runGitHubCadencePoller();
console.log(JSON.stringify(r, null, 2));
process.exit(0);
