import { describe, expect, it } from "vitest";
import { canResearch, parseResearchSources, publicSourceUrl, researchEvidence, researchQuerySchema } from "./osint";

describe("documented public research", () => {
  it("requires an owner or invited admin before research", () => {
    expect(canResearch("owner")).toBe(true);
    expect(canResearch("admin")).toBe(true);
    expect(canResearch(null)).toBe(false);
  });
  it("rejects empty and oversized queries", () => {
    expect(researchQuerySchema.safeParse("   ").success).toBe(false);
    expect(researchQuerySchema.safeParse("a".repeat(501)).success).toBe(false);
    expect(researchQuerySchema.parse("  منظمة الصحة العالمية  ")).toBe("منظمة الصحة العالمية");
  });
  it("returns genuine source URLs and ignores unsafe or duplicate links", () => {
    const sources = parseResearchSources({ success: true, data: { web: [
      { title: "WHO", url: "https://www.who.int/about", description: "Official organization overview" },
      { url: "https://www.who.int/about" },
      { url: "javascript:alert(1)" },
      { url: "https://127.0.0.1/private" },
    ] } });
    expect(sources).toEqual([{ title: "WHO", url: "https://www.who.int/about", excerpt: "Official organization overview" }]);
    expect(JSON.parse(researchEvidence(sources))).toEqual([{ reference: 1, title: "WHO", url: "https://www.who.int/about", excerpt: "Official organization overview" }]);
  });
  it("does not turn provider errors into empty successful results", () => {
    expect(() => parseResearchSources({ success: false, error: "Search failed" })).toThrow("Search failed");
    expect(parseResearchSources({ success: true, data: { web: [] } })).toEqual([]);
  });
  it("rejects credential-bearing and local links", () => {
    expect(publicSourceUrl("https://user:pass@example.org")).toBeNull();
    expect(publicSourceUrl("http://localhost/info")).toBeNull();
    expect(publicSourceUrl("https://www.who.int")).toBe("https://www.who.int/");
  });
});