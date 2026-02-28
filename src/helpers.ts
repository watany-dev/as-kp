import YAML from "yaml";
import type { Json, SkillDoc } from "./types.js";

const EN_STOPWORDS = new Set([
  "the",
  "a",
  "an",
  "and",
  "or",
  "to",
  "of",
  "in",
  "on",
  "for",
  "with",
  "without",
  "by",
  "is",
  "are",
  "be",
  "as",
  "at",
  "from",
  "that",
  "this",
  "it",
  "you",
  "your",
  "we",
  "our",
  "can",
  "should",
  "must",
  "may",
  "might",
  "will",
  "not",
  "do",
  "does",
  "did",
  "done",
  "use",
  "using",
  "used",
]);

const FRONTMATTER_DELIM = "---";

export function safeKebab(input: string): string {
  let s = input.trim();
  s = s.replace(/_/g, "-");
  s = s.replace(/\s+/g, "-");
  s = s.replace(/[^a-zA-Z0-9-]/g, "-");
  s = s.replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "");
  return s ? s.toLowerCase() : "unnamed-skill";
}

export function titleCaseFromKebab(kebab: string): string {
  const parts = kebab.split(/[-_]+/).filter(Boolean);
  if (parts.length === 0) return kebab;
  return parts
    .map((p) => {
      if (p.length <= 3) return p.toUpperCase();
      const first = p[0];
      return first ? first.toUpperCase() + p.slice(1) : p;
    })
    .join(" ");
}

export function extractHeadings(mdBody: string): string {
  const lines = mdBody.split(/\r?\n/);
  const headings: string[] = [];
  for (const line of lines) {
    if (/^\s{0,3}#{1,6}\s+\S/.test(line)) {
      headings.push(line.replace(/^\s{0,3}#{1,6}\s+/, "").trim());
    }
  }
  return headings.join("\n");
}

export function tokenizeEnglish(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/g)
    .filter((t) => t.length >= 2 && !EN_STOPWORDS.has(t));
}

export function tokenizeJapaneseCandidates(text: string): string[] {
  const seqs = text.match(/[一-龠々〆ヵヶぁ-ゖァ-ヺー]{2,12}/g);
  return seqs ?? [];
}

export function topKFrequent(tokens: string[], k: number): string[] {
  const freq = new Map<string, number>();
  for (const t of tokens) {
    freq.set(t, (freq.get(t) ?? 0) + 1);
  }
  const items = [...freq.entries()].sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    return a[0].localeCompare(b[0]);
  });
  return items.slice(0, k).map(([t]) => t);
}

export function dedupePreserve(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of items) {
    const s = x.trim();
    if (!s) continue;
    if (seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

export function splitCsv(s: string): string[] {
  return s
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
}

export function buildKeywords(skill: SkillDoc, forced?: string[]): string[] {
  if (forced && forced.length > 0) {
    return dedupePreserve(forced).slice(0, 18);
  }

  const fm = skill.rawFrontmatter;
  for (const key of ["keywords", "tags"]) {
    const v = fm[key];
    if (Array.isArray(v) && v.length > 0) {
      return dedupePreserve(v.map(String)).slice(0, 18);
    }
    if (typeof v === "string" && v.trim()) {
      return dedupePreserve(splitCsv(v)).slice(0, 18);
    }
  }

  const nameKebab = safeKebab(skill.name);
  const nameParts = nameKebab.split(/[-_]+/).filter(Boolean);
  const headingText = extractHeadings(skill.body);
  const baseText = `${skill.description}\n${headingText}\n${nameKebab}\n${skill.name}`;

  const enTokens = tokenizeEnglish(baseText);
  const jpTokens = tokenizeJapaneseCandidates(headingText);

  const enTop = topKFrequent(enTokens, 10);
  const jpTop = topKFrequent(jpTokens, 6);

  const candidates: string[] = [];
  candidates.push(nameKebab);
  candidates.push(...nameParts);
  candidates.push(...enTop);
  candidates.push(...jpTop);
  candidates.push(`/${nameKebab}`);

  return dedupePreserve(candidates).slice(0, 18);
}

export function yamlFrontmatterBlock(data: Json): string {
  const y = YAML.stringify(data).trimEnd();
  return `${FRONTMATTER_DELIM}\n${y}\n${FRONTMATTER_DELIM}\n`;
}
