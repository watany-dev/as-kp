# CLAUDE.md

This file provides guidance to Claude Code when working with this repository.

## Project Overview

askp (Agent Skill to Kiro Power) is a CLI tool that converts SKILL.md files
into Kiro Power format (POWER.md + steering/ + resources/).

## Tech Stack

- **Runtime**: Bun
- **Language**: TypeScript (ESM)
- **CLI Framework**: Commander
- **Testing**: Vitest (unit)
- **Linter**: oxlint
- **Formatter**: Biome

## Common Commands

```bash
bun run build         # Build (tsc + rename cli.mjs + chmod)
bun run test          # Run unit tests
bun run test:coverage # Run tests with coverage (95% threshold)
bun run test:watch    # Watch mode
bun run lint          # oxlint
bun run format:check  # Biome formatting check
bun run check         # TypeScript type check
bun run dead-code     # knip unused export detection
bun run audit         # Dependency vulnerability audit
bun run ci            # Run ALL CI checks (recommended before push)
```

## Completion Requirements

Before committing, **must** run `bun run ci`:

```bash
bun run ci
```

This runs in order (matching GitHub Actions):
1. lint — oxlint
2. format:check — Biome
3. check — TypeScript type check
4. dead-code — knip
5. audit — dependency vulnerability check
6. test:coverage — Vitest with 95% threshold
7. build — production build

**Do not skip any of these steps.**

## Architecture

```
src/
├── types.ts       # Type definitions (SkillDoc, ConvertOptions, etc.)
├── helpers.ts     # Pure utility functions (no I/O)
├── converter.ts   # Core conversion logic (file I/O)
├── cli.ts         # CLI entry point (commander, thin wrapper)
└── index.ts       # Barrel export for library use
```

- **helpers.ts** — Pure functions, zero side effects. Easy to unit test.
- **converter.ts** — File I/O operations. Test with temp directories.
- **cli.ts** — Thin commander wrapper. Excluded from coverage.

## TDD Cycle

1. **Red**: Write failing test
2. **Green**: Minimal implementation
3. **Refactor**: Improve code

## Tidy First? (Kent Beck)

- Separate structural changes from functional changes
- Small tidying in separate commits
- Guard clauses, dead code removal, normalize symmetries
