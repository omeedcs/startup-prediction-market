import { db, schema } from "@/db/client";
import { eq } from "drizzle-orm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const POLL_MS = 1500;
const HEARTBEAT_MS = 25_000;
const MAX_DURATION_MS = 60_000 * 4;

type MarketState = {
  qYes: number;
  qNo: number;
  bParam: number;
  volume: number;
  status: string;
};

async function readState(id: string): Promise<MarketState | null> {
  const [m] = await db
    .select({
      qYes: schema.markets.qYes,
      qNo: schema.markets.qNo,
      bParam: schema.markets.bParam,
      volume: schema.markets.volume,
      status: schema.markets.status,
    })
    .from(schema.markets)
    .where(eq(schema.markets.id, id))
    .limit(1);
  return m ?? null;
}

function sameState(a: MarketState | null, b: MarketState | null): boolean {
  if (!a || !b) return false;
  return (
    a.qYes === b.qYes &&
    a.qNo === b.qNo &&
    a.bParam === b.bParam &&
    a.volume === b.volume &&
    a.status === b.status
  );
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const encoder = new TextEncoder();
  const startedAt = Date.now();

  const stream = new ReadableStream({
    async start(controller) {
      let cancelled = false;
      let lastState: MarketState | null = null;

      const send = (event: string, data: unknown) => {
        if (cancelled) return;
        const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
        try {
          controller.enqueue(encoder.encode(payload));
        } catch {
          cancelled = true;
        }
      };

      const initial = await readState(id);
      if (!initial) {
        send("error", { error: "not found" });
        controller.close();
        return;
      }
      lastState = initial;
      send("state", initial);

      const heartbeat = setInterval(() => send("ping", { t: Date.now() }), HEARTBEAT_MS);

      const poll = async () => {
        while (!cancelled) {
          if (Date.now() - startedAt > MAX_DURATION_MS) {
            send("bye", { reason: "max-duration" });
            cancelled = true;
            break;
          }
          await new Promise((r) => setTimeout(r, POLL_MS));
          if (cancelled) break;
          const next = await readState(id);
          if (next && !sameState(next, lastState)) {
            lastState = next;
            send("state", next);
          }
        }
        clearInterval(heartbeat);
        try { controller.close(); } catch { /* already closed */ }
      };

      req.signal.addEventListener("abort", () => {
        cancelled = true;
        clearInterval(heartbeat);
        try { controller.close(); } catch { /* already closed */ }
      });

      poll();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
      "connection": "keep-alive",
    },
  });
}
