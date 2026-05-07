import { runNewsPoller } from "@/workers/news-poller";
const r = await runNewsPoller();
console.log(JSON.stringify(r, null, 2));
process.exit(0);
