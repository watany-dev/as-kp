# Conversion Specification

SKILL.md → Kiro Power 変換ロジックの仕様書。

## Status

- Version: 0.1.0
- Last updated: 2026-02-28

## Overview

askp は Agent Skill パッケージ（`SKILL.md` を含むディレクトリ）を Kiro Power パッケージに変換する。変換は以下のマッピングで行われる:

| Input | Output | 説明 |
|---|---|---|
| `SKILL.md` frontmatter | `POWER.md` YAML frontmatter | name, displayName, description, keywords |
| `SKILL.md` body | `steering/<name>.md` | ヘッダー付きで原文を保持 |
| 非 SKILL.md ファイル | `resources/` | バックアップ/swap ファイルを除外してコピー |
| (optional) mcp.json テンプレート | `mcp.json` | そのままコピー |
| (generated) | `convert-manifest.json` | 変換メタデータ |

## Input: SKILL.md Format

```yaml
---
name: my-skill          # optional (fallback: directory basename)
description: Does X     # optional (fallback: default message)
keywords:               # optional (array or CSV string)
  - review
  - automation
tags:                   # optional (keywords の fallback)
  - ci
---

# Workflow
Step-by-step instructions...
```

### Frontmatter Parsing

- パーサー: `gray-matter` ライブラリ
- `data` プロパティからフロントマターを抽出
- body は先頭の空行を除去 (`replace(/^\n+/, "")`)

### Fallback Rules

| Field | Condition | Fallback |
|---|---|---|
| `name` | 空文字 or 未定義 | `path.basename(path.resolve(skillDir))` |
| `description` | 空文字 or 未定義 | `"Converted from Agent Skill. (No description provided in SKILL.md frontmatter.)"` |

## Output: Power Package Structure

```
<powerDir>/
├── POWER.md
├── steering/
│   └── <power-name-kebab>.md
├── resources/         (--no-resources で省略可)
│   └── [copied files]
├── mcp.json           (--mcp-template 指定時のみ)
└── convert-manifest.json
```

### POWER.md

YAML フロントマター + Markdown セクションで構成。

**Frontmatter fields:**

```yaml
---
name: <power-name-kebab>
displayName: <Title Case Name>
description: <skill.description>
keywords:
  - <extracted or forced keywords>
---
```

**Markdown sections:**

1. `# <displayName>` — タイトル
2. `## Onboarding` — 変換元の説明、steering への参照
3. `## What this Power provides` — description の再掲
4. `## Detailed workflow` — steering ファイルへのリンク
5. `## Notes` — keywords の運用注意

### steering/\<name\>.md

```markdown
# Converted Skill: <skill.name>

This file contains the original SKILL.md body content.

---

<original body, trimmed at end>
```

### resources/

`skillDir` 内の非 SKILL.md ファイルを再帰コピー。

**除外規則:**

| Pattern | 理由 |
|---|---|
| `SKILL.md` | 変換元（重複防止） |
| `*~` | エディタバックアップファイル |
| `*.swp` | vim swap ファイル |
| `.git/`, `.svn/`, `__pycache__/` | VCS / キャッシュディレクトリ |

### convert-manifest.json

```json
{
  "id": "<12-char hex random>",
  "convertedAt": "<ISO 8601 timestamp>",
  "platform": {
    "node": "<process.version>",
    "os": "<os.platform()> <os.release()>"
  },
  "inputSkillDir": "<absolute path>",
  "outputPowerDir": "<absolute path>",
  "skill": { "name": "...", "description": "..." },
  "power": { "name": "...", "displayName": "...", "keywords": [...] },
  "options": {
    "overwrite": false,
    "dryRun": false,
    "noResources": false,
    "mcpTemplateProvided": false,
    "mcpWritten": false
  },
  "copiedAssets": [
    { "src": "relative/path", "dst": "resources/relative/path" }
  ]
}
```

## Name Transformation

### safeKebab(input)

入力文字列を安全な kebab-case に変換する。

1. `trim()` — 前後の空白を除去
2. `_` → `-` に置換
3. 空白 → `-` に置換
4. 非 ASCII / 非英数字 → `-` に置換
5. 連続ハイフンを1つに圧縮
6. 先頭・末尾のハイフンを除去
7. 小文字化
8. 空文字列の場合 → `"unnamed-skill"` を返す

### titleCaseFromKebab(kebab)

kebab-case からタイトルケースに変換する。

1. `[-_]+` で分割し、空要素を除外
2. 各パート:
   - 3文字以下 → 全大文字 (e.g., `pr` → `PR`)
   - 4文字以上 → 先頭のみ大文字 (e.g., `review` → `Review`)
3. スペースで結合

## Conversion Pipeline

`convert()` 関数の実行フロー:

```
1. loadSkill(skillDir)
   └─ SKILL.md 読み込み + frontmatter パース

2. Name/Display 生成
   ├─ safeKebab(skill.name)     → powerNameKebab
   └─ titleCaseFromKebab(kebab) → displayName

3. キーワード抽出
   └─ buildKeywords(skill, opts.keywordsForced)

4. パス検証
   ├─ powerDir ≠ skillDir
   ├─ powerDir not inside skillDir
   └─ skillDir not inside powerDir

5. 出力ディレクトリ処理
   ├─ 存在 + !overwrite → Error
   ├─ 存在 + overwrite  → 削除して再作成
   └─ 不在              → 新規作成

6. ファイル出力
   ├─ POWER.md              ← renderPowerMd()
   ├─ steering/<name>.md    ← renderSteeringMd()
   ├─ resources/             ← copyResources()
   ├─ mcp.json (optional)   ← テンプレートからコピー
   └─ convert-manifest.json ← メタデータ生成

7. 完了サマリー出力 (stdout)
```

## Error Handling

| Condition | Error Message |
|---|---|
| SKILL.md 不在 | `SKILL.md not found in: <dir>` |
| 出力先が既存 (overwrite なし) | `Output directory exists: <dir> (use --overwrite to replace)` |
| mcp-template 不在 | `--mcp-template not found: <path>` |
| 出力先 = 入力元 | `Output directory must differ from skill directory: <dir>` |
| 出力先が入力元の中 | `Output directory must not be inside the skill directory: ...` |
| 入力元が出力先の中 | `Skill directory must not be inside the output directory: ...` |

## Dry-Run Behavior

`--dry-run` が有効な場合:

- ファイル/ディレクトリの書き込みを一切行わない
- 既存ディレクトリの削除も行わない（overwrite と併用時）
- `copyResources` はコピー対象リストを返すが実際にはコピーしない
- manifest は生成されるが書き込まない
- stdout にサマリーを出力（`"would write"` / `"would copy"` 表記）
