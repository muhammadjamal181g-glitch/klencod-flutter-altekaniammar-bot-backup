import { z } from "zod";
import type { Role } from "./logic";

export const researchQuerySchema = z.string().trim().min(3).max(500);

export function canResearch(role: Role | null): boolean {
  return role === "owner" || role === "admin";
}

export type ResearchSource = { title: string; url: string; excerpt: string };

const searchResponseSchema = z.object({
  success: z.boolean(),
  error: z.string().optional(),
  data: z.object({
    web: z.array(z.object({
      url: z.string(),
      title: z.string().optional(),
      description: z.string().optional(),
      markdown: z.string().optional(),
    })).optional(),
  }).optional(),
});

export function publicSourceUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    if (!host.includes('.') || host.endsWith('.local') || host.endsWith('.localhost') ||
        host.includes(':') || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function parseResearchSources(raw: unknown): ResearchSource[] {
  const response = searchResponseSchema.parse(raw);
  if (!response.success) throw new Error(response.error ?? "Search provider rejected request");
  const seen = new Set<string>();
  const sources: ResearchSource[] = [];
  for (const result of response.data?.web ?? []) {
    const url = publicSourceUrl(result.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    sources.push({
      title: (result.title || new URL(url).hostname).slice(0, 200),
      url,
      excerpt: (result.markdown || result.description || "").slice(0, 3500),
    });
  }
  return sources.slice(0, 5);
}

export function researchEvidence(sources: ResearchSource[]): string {
  return JSON.stringify(sources.map((source, i) => ({ reference: i + 1, ...source })));
}