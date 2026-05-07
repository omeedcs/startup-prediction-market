import { runGitHubTrendingPoller } from "@/workers/github-trending-poller";
const r = await runGitHubTrendingPoller();
console.log(JSON.stringify(r, null, 2));
process.exit(0);
