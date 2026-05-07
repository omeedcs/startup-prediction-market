import { runHNPoller } from "@/workers/hn-poller";

async function main() {
  console.log("Running HN poller against seeded companies...");
  const summary = await runHNPoller();
  console.log("Summary:");
  console.log(JSON.stringify(summary, null, 2));
  if (summary.errors.length > 0) {
    console.warn(`Encountered ${summary.errors.length} per-company errors (run continued).`);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error("Poller failed:", err);
  process.exit(1);
});
