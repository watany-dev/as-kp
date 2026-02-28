import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import fse from "fs-extra";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  convert,
  copyResources,
  loadSkill,
  renderPowerMd,
  renderSteeringMd,
  walkDir,
} from "./converter.js";
import type { SkillDoc } from "./types.js";

let tmpDir: string;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "askp-test-"));
});

afterEach(async () => {
  await fse.remove(tmpDir);
});

async function createSkillDir(
  dir: string,
  frontmatter: string,
  body: string,
  extraFiles?: Record<string, string>,
): Promise<string> {
  const skillDir = path.join(dir, "test-skill");
  await fse.ensureDir(skillDir);
  await fs.writeFile(
    path.join(skillDir, "SKILL.md"),
    `---\n${frontmatter}\n---\n\n${body}`,
    "utf8",
  );
  if (extraFiles) {
    for (const [name, content] of Object.entries(extraFiles)) {
      const filePath = path.join(skillDir, name);
      await fse.ensureDir(path.dirname(filePath));
      await fs.writeFile(filePath, content, "utf8");
    }
  }
  return skillDir;
}

describe("loadSkill", () => {
  it("reads SKILL.md and parses frontmatter", async () => {
    const skillDir = await createSkillDir(
      tmpDir,
      'name: my-skill\ndescription: "A test skill"',
      "# Workflow\nDo things",
    );
    const skill = await loadSkill(skillDir);
    expect(skill.name).toBe("my-skill");
    expect(skill.description).toBe("A test skill");
    expect(skill.body).toContain("# Workflow");
  });

  it("throws if SKILL.md missing", async () => {
    const emptyDir = path.join(tmpDir, "empty");
    await fse.ensureDir(emptyDir);
    await expect(loadSkill(emptyDir)).rejects.toThrow("SKILL.md not found");
  });

  it("uses directory name as fallback when name field empty", async () => {
    const skillDir = await createSkillDir(tmpDir, "description: test", "body");
    const skill = await loadSkill(skillDir);
    expect(skill.name).toBe("test-skill");
  });

  it("uses default description when field empty", async () => {
    const skillDir = await createSkillDir(tmpDir, "name: my-skill", "body");
    const skill = await loadSkill(skillDir);
    expect(skill.description).toContain("Converted from Agent Skill");
  });
});

describe("renderPowerMd", () => {
  const skill: SkillDoc = {
    name: "test-skill",
    description: "A test skill",
    body: "# Workflow",
    rawFrontmatter: {},
  };

  it("contains YAML frontmatter with correct fields", () => {
    const result = renderPowerMd(skill, "test-skill", "Test Skill", ["test", "skill"]);
    expect(result).toMatch(/^---\n/);
    expect(result).toContain("name: test-skill");
    expect(result).toContain("displayName: Test Skill");
    expect(result).toContain("description: A test skill");
    expect(result).toContain("keywords:");
  });

  it("contains structured sections", () => {
    const result = renderPowerMd(skill, "test-skill", "Test Skill", []);
    expect(result).toContain("# Test Skill");
    expect(result).toContain("## Onboarding");
    expect(result).toContain("## What this Power provides");
    expect(result).toContain("## Detailed workflow");
    expect(result).toContain("steering/test-skill.md");
  });
});

describe("renderSteeringMd", () => {
  it("contains header and original body", () => {
    const skill: SkillDoc = {
      name: "my-skill",
      description: "desc",
      body: "# Step 1\nDo this\n# Step 2\nDo that",
      rawFrontmatter: {},
    };
    const result = renderSteeringMd(skill);
    expect(result).toContain("# Converted Skill: my-skill");
    expect(result).toContain("# Step 1");
    expect(result).toContain("# Step 2");
    expect(result).toContain("Do this");
    expect(result).toContain("Do that");
  });

  it("preserves original body verbatim", () => {
    const body = "Some **markdown** with `code` and\nmultiple lines";
    const skill: SkillDoc = {
      name: "test",
      description: "desc",
      body,
      rawFrontmatter: {},
    };
    const result = renderSteeringMd(skill);
    expect(result).toContain(body.trimEnd());
  });
});

describe("walkDir", () => {
  it("walks directory recursively", async () => {
    const dir = path.join(tmpDir, "walk-test");
    await fse.ensureDir(path.join(dir, "sub"));
    await fs.writeFile(path.join(dir, "a.txt"), "a");
    await fs.writeFile(path.join(dir, "sub", "b.txt"), "b");

    const files = await walkDir(dir);
    const relPaths = files.map((f) => f.relPath).sort();
    expect(relPaths).toEqual(["a.txt", path.join("sub", "b.txt")]);
  });

  it("skips .git directories", async () => {
    const dir = path.join(tmpDir, "walk-git");
    await fse.ensureDir(path.join(dir, ".git"));
    await fs.writeFile(path.join(dir, ".git", "config"), "git");
    await fs.writeFile(path.join(dir, "file.txt"), "content");

    const files = await walkDir(dir);
    expect(files).toHaveLength(1);
    expect(files[0]?.relPath).toBe("file.txt");
  });

  it("skips symlinks (non-file, non-directory entries)", async () => {
    const dir = path.join(tmpDir, "walk-symlink");
    await fse.ensureDir(dir);
    await fs.writeFile(path.join(dir, "real.txt"), "real");
    await fs.symlink("/nonexistent-target", path.join(dir, "broken-link"));

    const files = await walkDir(dir);
    const relPaths = files.map((f) => f.relPath);
    expect(relPaths).toEqual(["real.txt"]);
  });
});

describe("copyResources", () => {
  it("copies non-SKILL.md files to resources/", async () => {
    const skillDir = await createSkillDir(tmpDir, "name: test", "body", {
      "template.txt": "template content",
    });
    const powerDir = path.join(tmpDir, "power-out");
    await fse.ensureDir(powerDir);

    const copied = await copyResources(skillDir, powerDir, false, false);
    expect(copied).toHaveLength(1);
    expect(copied[0]?.src).toBe("template.txt");

    const content = await fs.readFile(path.join(powerDir, "resources", "template.txt"), "utf8");
    expect(content).toBe("template content");
  });

  it("skips SKILL.md", async () => {
    const skillDir = await createSkillDir(tmpDir, "name: test", "body");
    const powerDir = path.join(tmpDir, "power-out");
    await fse.ensureDir(powerDir);

    const copied = await copyResources(skillDir, powerDir, false, false);
    expect(copied).toHaveLength(0);
  });

  it("skips backup and swap files", async () => {
    const skillDir = await createSkillDir(tmpDir, "name: test", "body", {
      "file.txt~": "backup",
      "file.swp": "swap",
      "valid.txt": "valid",
    });
    const powerDir = path.join(tmpDir, "power-out");
    await fse.ensureDir(powerDir);

    const copied = await copyResources(skillDir, powerDir, false, false);
    expect(copied).toHaveLength(1);
    expect(copied[0]?.src).toBe("valid.txt");
  });

  it("returns empty when noResources is true", async () => {
    const skillDir = await createSkillDir(tmpDir, "name: test", "body", {
      "file.txt": "content",
    });
    const powerDir = path.join(tmpDir, "power-out");

    const copied = await copyResources(skillDir, powerDir, false, true);
    expect(copied).toHaveLength(0);
  });

  it("does not write files in dry-run mode", async () => {
    const skillDir = await createSkillDir(tmpDir, "name: test", "body", {
      "file.txt": "content",
    });
    const powerDir = path.join(tmpDir, "power-out");

    const copied = await copyResources(skillDir, powerDir, true, false);
    expect(copied).toHaveLength(1);

    const resourceExists = await fse
      .access(path.join(powerDir, "resources", "file.txt"))
      .then(() => true)
      .catch(() => false);
    expect(resourceExists).toBe(false);
  });
});

describe("convert", () => {
  it("creates POWER.md, steering, and manifest in output dir", async () => {
    const skillDir = await createSkillDir(
      tmpDir,
      'name: my-skill\ndescription: "A test skill"',
      "# Workflow\nDo things",
    );
    const powerDir = path.join(tmpDir, "power-out");

    await convert(skillDir, powerDir, {
      overwrite: false,
      dryRun: false,
      noResources: false,
    });

    const powerMd = await fs.readFile(path.join(powerDir, "POWER.md"), "utf8");
    expect(powerMd).toContain("name: my-skill");
    expect(powerMd).toContain("# MY Skill");

    const steeringMd = await fs.readFile(path.join(powerDir, "steering", "my-skill.md"), "utf8");
    expect(steeringMd).toContain("# Workflow");

    const manifest = JSON.parse(
      await fs.readFile(path.join(powerDir, "convert-manifest.json"), "utf8"),
    );
    expect(manifest.skill.name).toBe("my-skill");
    expect(manifest.power.name).toBe("my-skill");
  });

  it("dry-run writes no files", async () => {
    const skillDir = await createSkillDir(tmpDir, "name: test", "body");
    const powerDir = path.join(tmpDir, "power-dry");

    await convert(skillDir, powerDir, {
      overwrite: false,
      dryRun: true,
      noResources: false,
    });

    const exists = await fse
      .access(powerDir)
      .then(() => true)
      .catch(() => false);
    expect(exists).toBe(false);
  });

  it("throws if output dir exists without --overwrite", async () => {
    const skillDir = await createSkillDir(tmpDir, "name: test", "body");
    const powerDir = path.join(tmpDir, "power-existing");
    await fse.ensureDir(powerDir);

    await expect(
      convert(skillDir, powerDir, {
        overwrite: false,
        dryRun: false,
        noResources: false,
      }),
    ).rejects.toThrow("Output directory exists");
  });

  it("overwrites existing output dir with --overwrite", async () => {
    const skillDir = await createSkillDir(tmpDir, "name: test\ndescription: desc", "body");
    const powerDir = path.join(tmpDir, "power-overwrite");
    await fse.ensureDir(powerDir);
    await fs.writeFile(path.join(powerDir, "old-file.txt"), "old");

    await convert(skillDir, powerDir, {
      overwrite: true,
      dryRun: false,
      noResources: false,
    });

    const oldFileExists = await fse
      .access(path.join(powerDir, "old-file.txt"))
      .then(() => true)
      .catch(() => false);
    expect(oldFileExists).toBe(false);

    const powerMd = await fs.readFile(path.join(powerDir, "POWER.md"), "utf8");
    expect(powerMd).toContain("name: test");
  });

  it("skips resources with --no-resources", async () => {
    const skillDir = await createSkillDir(tmpDir, "name: test\ndescription: d", "body", {
      "extra.txt": "extra",
    });
    const powerDir = path.join(tmpDir, "power-nores");

    await convert(skillDir, powerDir, {
      overwrite: false,
      dryRun: false,
      noResources: true,
    });

    const resourcesExists = await fse
      .access(path.join(powerDir, "resources"))
      .then(() => true)
      .catch(() => false);
    expect(resourcesExists).toBe(false);
  });

  it("copies mcp.json from template", async () => {
    const skillDir = await createSkillDir(tmpDir, "name: test\ndescription: d", "body");
    const powerDir = path.join(tmpDir, "power-mcp");
    const tplPath = path.join(tmpDir, "mcp-template.json");
    await fs.writeFile(tplPath, '{"mcpServers": {}}', "utf8");

    await convert(skillDir, powerDir, {
      overwrite: false,
      dryRun: false,
      noResources: false,
      mcpTemplate: tplPath,
    });

    const mcpContent = await fs.readFile(path.join(powerDir, "mcp.json"), "utf8");
    expect(mcpContent).toBe('{"mcpServers": {}}');
  });

  it("forces specific keywords", async () => {
    const skillDir = await createSkillDir(tmpDir, "name: test\ndescription: d", "body");
    const powerDir = path.join(tmpDir, "power-kw");

    await convert(skillDir, powerDir, {
      overwrite: false,
      dryRun: false,
      noResources: false,
      keywordsForced: ["alpha", "beta"],
    });

    const manifest = JSON.parse(
      await fs.readFile(path.join(powerDir, "convert-manifest.json"), "utf8"),
    );
    expect(manifest.power.keywords).toEqual(["alpha", "beta"]);
  });

  it("dry-run with overwrite does not remove existing dir", async () => {
    const skillDir = await createSkillDir(tmpDir, "name: test\ndescription: d", "body");
    const powerDir = path.join(tmpDir, "power-dry-overwrite");
    await fse.ensureDir(powerDir);
    await fs.writeFile(path.join(powerDir, "existing.txt"), "keep");

    await convert(skillDir, powerDir, {
      overwrite: true,
      dryRun: true,
      noResources: false,
    });

    const existingStillThere = await fse
      .access(path.join(powerDir, "existing.txt"))
      .then(() => true)
      .catch(() => false);
    expect(existingStillThere).toBe(true);
  });

  it("dry-run with mcp-template does not write mcp.json", async () => {
    const skillDir = await createSkillDir(tmpDir, "name: test\ndescription: d", "body");
    const powerDir = path.join(tmpDir, "power-dry-mcp");
    const tplPath = path.join(tmpDir, "mcp-tpl.json");
    await fs.writeFile(tplPath, '{"mcpServers": {}}', "utf8");

    await convert(skillDir, powerDir, {
      overwrite: false,
      dryRun: true,
      noResources: false,
      mcpTemplate: tplPath,
    });

    const mcpExists = await fse
      .access(path.join(powerDir, "mcp.json"))
      .then(() => true)
      .catch(() => false);
    expect(mcpExists).toBe(false);
  });

  it("throws if mcp-template not found", async () => {
    const skillDir = await createSkillDir(tmpDir, "name: test\ndescription: d", "body");
    const powerDir = path.join(tmpDir, "power-mcp-missing");

    await expect(
      convert(skillDir, powerDir, {
        overwrite: false,
        dryRun: false,
        noResources: false,
        mcpTemplate: "/nonexistent/mcp.json",
      }),
    ).rejects.toThrow("--mcp-template not found");
  });

  it("throws if output dir is the same as skill dir", async () => {
    const skillDir = await createSkillDir(tmpDir, "name: test\ndescription: d", "body");

    await expect(
      convert(skillDir, skillDir, {
        overwrite: false,
        dryRun: false,
        noResources: false,
      }),
    ).rejects.toThrow("Output directory must differ from skill directory");
  });

  it("throws if output dir is inside skill dir", async () => {
    const skillDir = await createSkillDir(tmpDir, "name: test\ndescription: d", "body");
    const powerDir = path.join(skillDir, "output");

    await expect(
      convert(skillDir, powerDir, {
        overwrite: false,
        dryRun: false,
        noResources: false,
      }),
    ).rejects.toThrow("Output directory must not be inside the skill directory");
  });

  it("throws if skill dir is inside output dir", async () => {
    const powerDir = path.join(tmpDir, "power-parent");
    const skillDir = await createSkillDir(powerDir, "name: test\ndescription: d", "body");

    await expect(
      convert(skillDir, powerDir, {
        overwrite: true,
        dryRun: false,
        noResources: false,
      }),
    ).rejects.toThrow("Skill directory must not be inside the output directory");
  });
});
