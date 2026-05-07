import { runAllPortfolios, runPortfolioPoller, type PortfolioSource } from "@/workers/portfolio-poller";

const arg = process.argv[2];
const SOURCES: PortfolioSource[] = ["techstars", "antler", "spc", "hf0", "neo", "pioneer", "500global"];

if (arg && (SOURCES as string[]).includes(arg)) {
  const r = await runPortfolioPoller(arg as PortfolioSource);
  console.log(JSON.stringify(r, null, 2));
} else {
  const r = await runAllPortfolios();
  console.log(JSON.stringify(r, null, 2));
}
process.exit(0);
