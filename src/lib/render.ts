/**
 * Headless browser rendering. Used by portfolio scrapers when the target
 * site is JS-rendered and static fetch returns empty.
 *
 * Architecture:
 * - Single shared chromium instance per process. Lazy-launched on first
 *   call. New page per render call (page.close after).
 * - Dynamic import so Vercel's serverless build doesn't try to bundle
 *   playwright (chromium binary is way too big for serverless functions).
 *   On platforms without playwright installed, renderHTML returns null
 *   and callers fall back to static fetch.
 * - Resource blocking: skip images, media, fonts, css. We only need the
 *   DOM, not the visual rendering. Cuts page load time substantially.
 *
 * Environment:
 * - SPM_DISABLE_PLAYWRIGHT=1 forces null returns (e.g. on Vercel cron).
 */

const DEFAULT_TIMEOUT_MS = 25_000;

// Use `any` for the dynamic playwright surface — strong typing isn't worth
// the loader gymnastics, and the surface area is small.
/* eslint-disable @typescript-eslint/no-explicit-any */
let browserPromise: Promise<any | null> | null = null;
let context: any = null;

function isDisabled(): boolean {
  return process.env.SPM_DISABLE_PLAYWRIGHT === "1";
}

async function getBrowser(): Promise<any | null> {
  if (isDisabled()) return null;
  if (browserPromise) return browserPromise;
  browserPromise = (async () => {
    try {
      const pw = (await import("playwright")) as any;
      const browser = await pw.chromium.launch({ headless: true });
      return browser;
    } catch (err) {
      console.warn("[render] playwright unavailable:", err instanceof Error ? err.message : err);
      return null;
    }
  })();
  return browserPromise;
}

async function getContext(): Promise<any | null> {
  if (context) return context;
  const browser = await getBrowser();
  if (!browser) return null;
  context = await browser.newContext({
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
      "(KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 spm-render/0.1",
    viewport: { width: 1366, height: 900 },
    locale: "en-US",
  });
  await context.route("**/*", (route: any) => {
    const t = route.request().resourceType();
    if (t === "image" || t === "media" || t === "font" || t === "stylesheet") {
      return route.abort();
    }
    return route.continue();
  });
  return context;
}

export type RenderOptions = {
  /** ms to wait for `networkidle`. Default 25000. */
  timeoutMs?: number;
  /** CSS selector to wait for before grabbing HTML. */
  waitFor?: string;
  /** Extra ms after networkidle to let post-hydration content settle. */
  settleMs?: number;
  /** If true, scroll to bottom (for infinite-list pages). Default false. */
  autoScroll?: boolean;
  /** Max number of scroll iterations when autoScroll is true. Default 60. */
  maxScrolls?: number;
};

/**
 * Render a URL via headless chromium and return the post-hydration HTML.
 * Returns null if playwright is unavailable or rendering fails.
 */
export async function renderHTML(url: string, opts: RenderOptions = {}): Promise<string | null> {
  const ctx = await getContext();
  if (!ctx) return null;

  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxScrolls = opts.maxScrolls ?? 60;
  const page = await ctx.newPage();
  try {
    await page.goto(url, { waitUntil: "networkidle", timeout: timeoutMs });
    if (opts.waitFor) {
      try {
        await page.waitForSelector(opts.waitFor, { timeout: 8000 });
      } catch { /* selector didn't appear; continue with what we have */ }
    }
    if (opts.autoScroll) {
      await page.evaluate(async (max: number) => {
        await new Promise<void>((resolve) => {
          let lastHeight = 0;
          let stagnant = 0;
          let iterations = 0;
          const id = window.setInterval(() => {
            window.scrollTo(0, document.body.scrollHeight);
            iterations += 1;
            if (document.body.scrollHeight === lastHeight) {
              stagnant += 1;
              if (stagnant >= 4 || iterations >= max) {
                window.clearInterval(id);
                resolve();
              }
            } else {
              stagnant = 0;
              lastHeight = document.body.scrollHeight;
            }
          }, 350);
        });
      }, maxScrolls);
    }
    if (opts.settleMs) {
      await new Promise((r) => setTimeout(r, opts.settleMs));
    }
    return (await page.content()) as string;
  } catch (err) {
    console.warn(`[render] ${url}: ${err instanceof Error ? err.message : err}`);
    return null;
  } finally {
    try { await page.close(); } catch { /* ignore */ }
  }
}

export async function closeBrowser(): Promise<void> {
  if (context) {
    try { await context.close(); } catch { /* ignore */ }
    context = null;
  }
  if (browserPromise) {
    const browser = await browserPromise;
    browserPromise = null;
    if (browser) {
      try { await browser.close(); } catch { /* ignore */ }
    }
  }
}
