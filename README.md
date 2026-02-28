# askp

Convert Agent Skills packages (SKILL.md) into Kiro Powers packages (POWER.md + steering/ + resources/).

![MIT License](https://img.shields.io/badge/license-MIT-blue.svg)

## Overview

askp is a CLI tool that transforms Agent Skill definitions into Kiro Power
format. It reads a SKILL.md file with YAML frontmatter, and produces:

- **POWER.md** — Power metadata and entry point
- **steering/\<name\>.md** — Original skill body preserved as steering instructions
- **resources/** — Non-SKILL.md files copied for reference
- **convert-manifest.json** — Conversion metadata for traceability

## Features

- YAML frontmatter parsing with gray-matter
- Automatic keyword extraction from headings and description (English + Japanese)
- Manual keyword override via `--keywords`
- Dry-run mode for safe previewing
- MCP template injection via `--mcp-template`
- Resource file copying with exclusion of backup/swap files
- Conversion manifest generation for audit trail

## Installation

Run directly without installing:

```bash
npx askp convert ./my-skill ./power-output
```

Or install globally:

```bash
bun install -g askp
askp convert ./my-skill ./power-output
```

## Usage

```bash
# Basic conversion
npx askp convert <skillDir> <powerDir>

# Preview without writing files
npx askp convert ./my-skill ./power-output --dry-run

# Overwrite existing output
npx askp convert ./my-skill ./power-output --overwrite

# Force specific keywords
npx askp convert ./my-skill ./power-output --keywords "pr,review,security"

# Include MCP configuration from template
npx askp convert ./my-skill ./power-output --mcp-template ./templates/mcp.json

# Skip resource file copying
npx askp convert ./my-skill ./power-output --no-resources
```

## Input Format (SKILL.md)

```yaml
---
name: my-skill
description: Does something useful
keywords:
  - review
  - automation
---

# Workflow

Step-by-step instructions...
```

## Output Structure

```
power-output/
├── POWER.md                  # Power metadata + entry point
├── steering/
│   └── my-skill.md           # Original SKILL.md body
├── resources/                # Copied non-SKILL.md files
│   └── ...
├── mcp.json                  # (only if --mcp-template provided)
└── convert-manifest.json     # Conversion metadata
```

## Development

```bash
bun install            # Install dependencies
bun run test           # Run tests
bun run test:coverage  # Run tests with 95% coverage threshold
bun run test:watch     # Watch mode
bun run lint           # oxlint
bun run format:check   # Biome formatting check
bun run check          # TypeScript type check
bun run dead-code      # knip unused export detection
bun run audit          # Dependency vulnerability audit
bun run ci             # Run ALL CI checks (recommended before push)
bun run build          # Production build
```

## Tech Stack

| Category       | Choice     |
|---------------|------------|
| Runtime       | Bun        |
| Language      | TypeScript |
| CLI Framework | Commander  |
| Test          | Vitest     |
| Linter        | oxlint     |
| Formatter     | Biome      |

## Release Process

1. Update `version` in `package.json`
2. Run `bun install` to update lockfile
3. Run `bun run ci` locally
4. Commit: `git commit -m "chore: bump version to X.Y.Z"`
5. Tag: `git tag vX.Y.Z`
6. Push: `git push origin main vX.Y.Z`

GitHub Actions will automatically validate, test, and publish to npm with provenance.

## License

[MIT](LICENSE)
