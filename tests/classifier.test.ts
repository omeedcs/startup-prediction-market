import { describe, expect, it } from "vitest";
import { sourceWeight, SOURCE_WEIGHTS, CATEGORIES } from "@/workers/classifier";

describe("classifier source weights", () => {
  it("authoritative sources are highest", () => {
    expect(sourceWeight("sec")).toBe(1.0);
    expect(sourceWeight("graveyard")).toBe(1.0);
    expect(sourceWeight("tc")).toBeGreaterThanOrEqual(0.9);
    expect(sourceWeight("news")).toBeGreaterThanOrEqual(0.8);
  });

  it("noisy social sources are lower", () => {
    expect(sourceWeight("hn")).toBeLessThan(sourceWeight("sec"));
    expect(sourceWeight("reddit")).toBeLessThan(sourceWeight("hn"));
    expect(sourceWeight("bsky")).toBeLessThan(sourceWeight("hn"));
  });

  it("unknown source falls back to neutral 0.5", () => {
    expect(sourceWeight("imaginary-source-xyz")).toBe(0.5);
  });

  it("all weights are in [0, 1]", () => {
    for (const v of Object.values(SOURCE_WEIGHTS)) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it("CATEGORIES is the canonical list", () => {
    expect(CATEGORIES).toContain("fundraise");
    expect(CATEGORIES).toContain("shutdown");
    expect(CATEGORIES).toContain("acquisition");
    expect(CATEGORIES).toContain("controversy");
    expect(CATEGORIES).toContain("other");
  });
});
