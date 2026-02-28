import crypto from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import fse from "fs-extra";
import matter from "gray-matter";
import { buildKeywords, safeKebab, titleCaseFromKebab, yamlFrontmatterBlock } from "./helpers.js";
import type { ConvertOptions, Json, SkillDoc, WalkFile } from "./types.js";

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function writeUtf8(filePath: string, content: string, dryRun: boolean): Promise<void> {
  if (dryRun) return;
  await fse.ensureDir(path.dirname(filePath));
  await fs.writeFile(filePath, content, "utf8");
}

function parseSkillMarkdown(md: string): { frontmatter: Json; body: string } {
  const parsed = matter(md);
  const fm = (parsed.data as Json) ?? {};
  const body = parsed.content.replace(/^\n+/, "");
  return { frontmatter: fm, body };
}

export async function loadSkill(skillDir: string): Promise<SkillDoc> {
  const skillMdPath = path.join(skillDir, "SKILL.md");
  if (!(await fileExists(skillMdPath))) {
    throw new Error(`SKILL.md not found in: ${skillDir}`);
  }
  const raw = await fs.readFile(skillMdPath, "utf8");
  const { frontmatter, body } = parseSkillMarkdown(raw);

  let name = String(frontmatter["name"] ?? "").trim();
  let description = String(frontmatter["description"] ?? "").trim();

  if (!name) name = path.basename(path.resolve(skillDir));
  if (!description) {
    description = "Converted from Agent Skill. (No description provided in SKILL.md frontmatter.)";
  }

  return { name, description, body, rawFrontmatter: frontmatter };
}

export function renderPowerMd(
  skill: SkillDoc,
  powerNameKebab: string,
  displayName: string,
  keywords: string[],
): string {
  const fm: Json = {
    name: powerNameKebab,
    displayName,
    description: skill.description,
    keywords,
  };

  const body = `# ${displayName}

## Onboarding
- This Power was converted from an Agent Skill package.
- Detailed workflows and checklists live in \`steering/\`.
- If you need external tool execution, add \`mcp.json\` separately (template-based).

## What this Power provides
- Capability focus: ${skill.description}

## Detailed workflow
- See: \`steering/${powerNameKebab}.md\`

## Notes
- Keywords control when the Power activates. Keep them precise to avoid false triggers.
`;

  return `${yamlFrontmatterBlock(fm)}\n${body}`;
}

export function renderSteeringMd(skill: SkillDoc): string {
  const header = `# Converted Skill: ${skill.name}

This file contains the original SKILL.md body content.

---

`;

  return `${header}${skill.body.trimEnd()}\n`;
}

export async function walkDir(rootDir: string): Promise<WalkFile[]> {
  const out: WalkFile[] = [];
  const rootAbs = path.resolve(rootDir);

  async function rec(currentAbs: string): Promise<void> {
    const entries = await fs.readdir(currentAbs, { withFileTypes: true });

    for (const ent of entries) {
      const abs = path.join(currentAbs, ent.name);
      const rel = path.relative(rootAbs, abs);

      if (ent.isDirectory()) {
        const first = rel.split(path.sep)[0];
        if (first === ".git" || first === ".svn" || first === "__pycache__") continue;
        await rec(abs);
        continue;
      }

      if (ent.isFile()) {
        out.push({ absPath: abs, relPath: rel });
      }
    }
  }

  await rec(rootAbs);
  return out;
}

export async function copyResources(
  skillDir: string,
  powerDir: string,
  dryRun: boolean,
  noResources: boolean,
): Promise<Array<{ src: string; dst: string }>> {
  if (noResources) return [];

  const files = await walkDir(skillDir);
  const copied: Array<{ src: string; dst: string }> = [];

  for (const f of files) {
    const base = path.basename(f.absPath);
    if (base === "SKILL.md") continue;
    if (base.endsWith("~") || base.endsWith(".swp")) continue;

    const dstAbs = path.join(powerDir, "resources", f.relPath);
    copied.push({ src: f.relPath, dst: path.join("resources", f.relPath) });

    if (dryRun) continue;
    await fse.ensureDir(path.dirname(dstAbs));
    await fse.copyFile(f.absPath, dstAbs);
  }

  return copied;
}

export async function convert(
  skillDir: string,
  powerDir: string,
  opts: ConvertOptions,
): Promise<void> {
  const skill = await loadSkill(skillDir);

  const powerNameKebab = safeKebab(skill.name);
  const displayName = titleCaseFromKebab(powerNameKebab);
  const keywords = buildKeywords(skill, opts.keywordsForced);

  const powerDirAbs = path.resolve(powerDir);
  const skillDirAbs = path.resolve(skillDir);

  if (powerDirAbs === skillDirAbs) {
    throw new Error(`Output directory must differ from skill directory: ${powerDirAbs}`);
  }
  if (powerDirAbs.startsWith(skillDirAbs + path.sep)) {
    throw new Error(
      `Output directory must not be inside the skill directory: ${powerDirAbs} is under ${skillDirAbs}`,
    );
  }
  if (skillDirAbs.startsWith(powerDirAbs + path.sep)) {
    throw new Error(
      `Skill directory must not be inside the output directory: ${skillDirAbs} is under ${powerDirAbs}`,
    );
  }

  const outExists = await fileExists(powerDirAbs);
  if (outExists) {
    if (!opts.overwrite) {
      throw new Error(`Output directory exists: ${powerDirAbs} (use --overwrite to replace)`);
    }
    if (!opts.dryRun) {
      await fse.remove(powerDirAbs);
    }
  }

  if (!opts.dryRun) {
    await fse.ensureDir(powerDirAbs);
  }

  const powerMd = renderPowerMd(skill, powerNameKebab, displayName, keywords);
  const steeringMd = renderSteeringMd(skill);

  await writeUtf8(path.join(powerDirAbs, "POWER.md"), powerMd, opts.dryRun);
  await writeUtf8(
    path.join(powerDirAbs, "steering", `${powerNameKebab}.md`),
    steeringMd,
    opts.dryRun,
  );

  const copiedAssets = await copyResources(skillDirAbs, powerDirAbs, opts.dryRun, opts.noResources);

  let mcpWritten = false;
  if (opts.mcpTemplate) {
    const tplAbs = path.resolve(opts.mcpTemplate);
    if (!(await fileExists(tplAbs))) {
      throw new Error(`--mcp-template not found: ${tplAbs}`);
    }
    if (!opts.dryRun) {
      await fse.copyFile(tplAbs, path.join(powerDirAbs, "mcp.json"));
    }
    mcpWritten = true;
  }

  const manifest = {
    id: crypto.randomBytes(6).toString("hex"),
    convertedAt: new Date().toISOString(),
    platform: { node: process.version, os: `${os.platform()} ${os.release()}` },
    inputSkillDir: skillDirAbs,
    outputPowerDir: powerDirAbs,
    skill: { name: skill.name, description: skill.description },
    power: { name: powerNameKebab, displayName, keywords },
    options: {
      overwrite: opts.overwrite,
      dryRun: opts.dryRun,
      noResources: opts.noResources,
      mcpTemplateProvided: Boolean(opts.mcpTemplate),
      mcpWritten,
    },
    copiedAssets,
  };

  await writeUtf8(
    path.join(powerDirAbs, "convert-manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    opts.dryRun,
  );

  console.log(opts.dryRun ? "Dry-run complete." : "Conversion complete.");
  console.log(`- Input : ${skillDirAbs}`);
  console.log(`- Output: ${powerDirAbs}`);
  console.log(`- POWER.md: ${opts.dryRun ? "would write" : "written"}`);
  console.log(`- steering/${powerNameKebab}.md: ${opts.dryRun ? "would write" : "written"}`);
  if (opts.noResources) {
    console.log("- resources/: skipped (--no-resources)");
  } else {
    console.log(
      `- resources/: ${opts.dryRun ? "would copy" : "copied"} ${copiedAssets.length} files`,
    );
  }
  if (opts.mcpTemplate) {
    console.log(`- mcp.json: ${opts.dryRun ? "would write" : "written"} (from template)`);
  }
}
