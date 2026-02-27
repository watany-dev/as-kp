import { describe, expect, it } from "vitest";
import {
  buildKeywords,
  dedupePreserve,
  extractHeadings,
  safeKebab,
  splitCsv,
  titleCaseFromKebab,
  tokenizeEnglish,
  tokenizeJapaneseCandidates,
  topKFrequent,
  yamlFrontmatterBlock,
} from "./helpers.js";
import type { SkillDoc } from "./types.js";

describe("safeKebab", () => {
  it("converts spaces to hyphens and lowercases", () => {
    expect(safeKebab("My Cool Skill")).toBe("my-cool-skill");
  });

  it("converts underscores to hyphens", () => {
    expect(safeKebab("my_cool_skill")).toBe("my-cool-skill");
  });

  it("returns unnamed-skill for empty string", () => {
    expect(safeKebab("")).toBe("unnamed-skill");
  });

  it("strips non-ASCII characters", () => {
    expect(safeKebab("日本語___name")).toBe("name");
  });

  it("collapses multiple hyphens", () => {
    expect(safeKebab("a---b---c")).toBe("a-b-c");
  });

  it("trims leading/trailing hyphens", () => {
    expect(safeKebab("--hello--")).toBe("hello");
  });

  it("handles mixed content", () => {
    expect(safeKebab("PR Review & Security")).toBe("pr-review-security");
  });
});

describe("titleCaseFromKebab", () => {
  it("capitalizes each word", () => {
    expect(titleCaseFromKebab("review-code")).toBe("Review Code");
  });

  it("uppercases short words (<=3 chars)", () => {
    expect(titleCaseFromKebab("pr-review")).toBe("PR Review");
  });

  it("handles single word", () => {
    expect(titleCaseFromKebab("hello")).toBe("Hello");
  });

  it("returns input for empty string", () => {
    expect(titleCaseFromKebab("")).toBe("");
  });
});

describe("extractHeadings", () => {
  it("extracts markdown headings", () => {
    const md = "# Heading 1\nSome text\n## Heading 2\nMore text\n### Heading 3";
    expect(extractHeadings(md)).toBe("Heading 1\nHeading 2\nHeading 3");
  });

  it("returns empty string for no headings", () => {
    expect(extractHeadings("Just some text\nNo headings here")).toBe("");
  });

  it("handles different heading levels", () => {
    const md = "# H1\n## H2\n### H3\n#### H4\n##### H5\n###### H6";
    expect(extractHeadings(md)).toBe("H1\nH2\nH3\nH4\nH5\nH6");
  });
});

describe("tokenizeEnglish", () => {
  it("removes stopwords and short tokens", () => {
    const result = tokenizeEnglish("The quick brown fox");
    expect(result).toEqual(["quick", "brown", "fox"]);
  });

  it("lowercases tokens", () => {
    const result = tokenizeEnglish("Hello WORLD");
    expect(result).toEqual(["hello", "world"]);
  });

  it("splits on non-alphanumeric characters", () => {
    const result = tokenizeEnglish("code-review & automation");
    expect(result).toEqual(["code", "review", "automation"]);
  });

  it("filters tokens shorter than 2 chars", () => {
    const result = tokenizeEnglish("I a go x hello");
    expect(result).toEqual(["go", "hello"]);
  });
});

describe("tokenizeJapaneseCandidates", () => {
  it("extracts Japanese character sequences", () => {
    const result = tokenizeJapaneseCandidates("プルリクエストのレビュー");
    expect(result.length).toBeGreaterThan(0);
  });

  it("returns empty array for ASCII-only text", () => {
    const result = tokenizeJapaneseCandidates("hello world");
    expect(result).toEqual([]);
  });

  it("ignores single-char Japanese", () => {
    const result = tokenizeJapaneseCandidates("あ い う");
    expect(result).toEqual([]);
  });
});

describe("topKFrequent", () => {
  it("returns top k tokens by frequency", () => {
    const result = topKFrequent(["a", "b", "a", "c", "a", "b"], 2);
    expect(result).toEqual(["a", "b"]);
  });

  it("handles ties by alphabetical order", () => {
    const result = topKFrequent(["b", "a", "c"], 2);
    expect(result).toEqual(["a", "b"]);
  });

  it("returns all when k exceeds unique tokens", () => {
    const result = topKFrequent(["a", "b"], 5);
    expect(result).toEqual(["a", "b"]);
  });

  it("returns empty for empty input", () => {
    expect(topKFrequent([], 3)).toEqual([]);
  });
});

describe("dedupePreserve", () => {
  it("removes duplicates preserving order", () => {
    expect(dedupePreserve(["a", "b", "a", "c"])).toEqual(["a", "b", "c"]);
  });

  it("filters empty strings", () => {
    expect(dedupePreserve(["a", "", "b", "  "])).toEqual(["a", "b"]);
  });

  it("trims whitespace", () => {
    expect(dedupePreserve(["  a  ", "a"])).toEqual(["a"]);
  });
});

describe("splitCsv", () => {
  it("splits comma-separated values", () => {
    expect(splitCsv("a, b, c")).toEqual(["a", "b", "c"]);
  });

  it("filters empty segments", () => {
    expect(splitCsv("a,,b, ,c")).toEqual(["a", "b", "c"]);
  });

  it("handles single value", () => {
    expect(splitCsv("hello")).toEqual(["hello"]);
  });
});

describe("buildKeywords", () => {
  const baseSkill: SkillDoc = {
    name: "test-skill",
    description: "A test skill for review",
    body: "# Workflow\n## Steps\nDo things",
    rawFrontmatter: {},
  };

  it("uses forced keywords when provided", () => {
    const result = buildKeywords(baseSkill, ["pr", "review", "security"]);
    expect(result).toEqual(["pr", "review", "security"]);
  });

  it("uses frontmatter keywords array", () => {
    const skill: SkillDoc = {
      ...baseSkill,
      rawFrontmatter: { keywords: ["alpha", "beta"] },
    };
    const result = buildKeywords(skill);
    expect(result).toEqual(["alpha", "beta"]);
  });

  it("uses frontmatter tags as fallback", () => {
    const skill: SkillDoc = {
      ...baseSkill,
      rawFrontmatter: { tags: ["tag1", "tag2"] },
    };
    const result = buildKeywords(skill);
    expect(result).toEqual(["tag1", "tag2"]);
  });

  it("uses frontmatter keywords string (csv)", () => {
    const skill: SkillDoc = {
      ...baseSkill,
      rawFrontmatter: { keywords: "one, two, three" },
    };
    const result = buildKeywords(skill);
    expect(result).toEqual(["one", "two", "three"]);
  });

  it("auto-extracts from name and description when no hints", () => {
    const result = buildKeywords(baseSkill);
    expect(result.length).toBeGreaterThan(0);
    expect(result).toContain("test-skill");
  });

  it("limits to 18 keywords max", () => {
    const forced = Array.from({ length: 25 }, (_, i) => `kw${i}`);
    const result = buildKeywords(baseSkill, forced);
    expect(result.length).toBeLessThanOrEqual(18);
  });

  it("deduplicates forced keywords", () => {
    const result = buildKeywords(baseSkill, ["a", "b", "a", "c"]);
    expect(result).toEqual(["a", "b", "c"]);
  });
});

describe("yamlFrontmatterBlock", () => {
  it("wraps data in YAML frontmatter delimiters", () => {
    const result = yamlFrontmatterBlock({ name: "test" });
    expect(result).toMatch(/^---\n/);
    expect(result).toMatch(/\n---\n$/);
    expect(result).toContain("name: test");
  });

  it("handles complex data", () => {
    const result = yamlFrontmatterBlock({ name: "x", keywords: ["a", "b"] });
    expect(result).toContain("name: x");
    expect(result).toContain("keywords:");
  });
});
