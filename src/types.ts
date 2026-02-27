export type Json = Record<string, unknown>;

export type SkillDoc = {
  name: string;
  description: string;
  body: string;
  rawFrontmatter: Json;
};

export type ConvertOptions = {
  overwrite: boolean;
  dryRun: boolean;
  noResources: boolean;
  keywordsForced?: string[] | undefined;
  mcpTemplate?: string | undefined;
};

export type WalkFile = {
  absPath: string;
  relPath: string;
};
