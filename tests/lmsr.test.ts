import { describe, expect, it } from "vitest";
import { priceYes, priceNo, quoteYes, quoteNo } from "@/lib/lmsr";

describe("lmsr math", () => {
  it("priceYes + priceNo sum to 1", () => {
    for (const [qY, qN, b] of [[0, 0, 100], [50, 0, 100], [0, 50, 100], [123, 456, 200]] as const) {
      const p = priceYes(qY, qN, b) + priceNo(qY, qN, b);
      expect(p).toBeCloseTo(1, 8);
    }
  });

  it("priceYes is 0.5 at q=0", () => {
    expect(priceYes(0, 0, 100)).toBeCloseTo(0.5, 10);
  });

  it("buying YES makes priceYes go up", () => {
    const before = priceYes(0, 0, 100);
    const q = quoteYes(0, 0, 100, 10);
    expect(q.priceYesAfter).toBeGreaterThan(before);
    expect(q.cost).toBeGreaterThan(0);
  });

  it("selling YES (negative shares) credits the seller", () => {
    const q = quoteYes(50, 0, 100, -10); // already long, sell 10
    expect(q.cost).toBeLessThan(0);
  });

  it("is numerically stable at large q", () => {
    const q = quoteYes(0, 0, 100, 5000);
    expect(Number.isFinite(q.cost)).toBe(true);
    expect(q.priceYesAfter).toBeGreaterThan(0.99);
  });

  it("buy then immediate sell ≈ no-op (within fee-free LMSR)", () => {
    const buy = quoteYes(0, 0, 100, 25);
    const sell = quoteYes(buy.qYesAfter, buy.qNoAfter, 100, -25);
    // Net cost should be ~0 (LMSR is path-independent over the same path)
    expect(buy.cost + sell.cost).toBeCloseTo(0, 6);
  });

  it("quoteNo mirrors quoteYes structure", () => {
    const q = quoteNo(0, 0, 100, 10);
    expect(q.cost).toBeGreaterThan(0);
    expect(q.priceYesAfter).toBeLessThan(0.5);
  });
});
