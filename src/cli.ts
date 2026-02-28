#!/usr/bin/env node

import { createRequire } from "node:module";
import { Command } from "commander";
import { convert } from "./converter.js";
import { splitCsv } from "./helpers.js";

const require = createRequire(import.meta.url);
const pkg = require("../package.json") as { version: string };

function parseKeywordsArg(s?: string): string[] | undefined {
  const v = (s ?? "").trim();
  if (!v) return undefined;
  return splitCsv(v);
}

async function main(): Promise<void> {
  const program = new Command();

  program
    .name("askp")
    .description("Convert Agent Skills packages into Kiro Powers packages.")
    .version(pkg.version);

  program
    .command("convert")
    .description("Convert a Skill directory (must contain SKILL.md) into a Power directory.")
    .argument("<skillDir>", "Path to the Agent Skill directory (must contain SKILL.md).")
    .argument("<powerDir>", "Path to the output Power directory.")
    .option("--overwrite", "Overwrite output directory if it exists.", false)
    .option("--dry-run", "Do not write files; only report actions.", false)
    .option("--keywords <csv>", "Comma-separated keywords to force (overrides extraction).", "")
    .option("--mcp-template <path>", "Path to an mcp.json template to copy into output.", "")
    .option("--no-resources", "Do not copy non-SKILL.md files into resources/.")
    .action(async (skillDir: string, powerDir: string, options: Record<string, unknown>) => {
      const forced = parseKeywordsArg(options["keywords"] as string | undefined);
      const mcpTemplate =
        ((options["mcpTemplate"] as string | undefined) ?? "").trim() || undefined;

      await convert(skillDir, powerDir, {
        overwrite: Boolean(options["overwrite"]),
        dryRun: Boolean(options["dryRun"]),
        noResources: !options["resources"],
        keywordsForced: forced,
        mcpTemplate,
      });
    });

  await program.parseAsync(process.argv);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? (e.stack ?? e.message) : String(e));
  process.exit(1);
});
