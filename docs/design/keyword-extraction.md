# Keyword Extraction Design

キーワード抽出アルゴリズムの設計書。

## Status

- Version: 0.1.0
- Last updated: 2026-02-28

## Overview

`buildKeywords()` は SKILL.md のメタデータと本文から、Power のアクティベーションに使用するキーワードを自動抽出する。3段階のフォールバック戦略で柔軟に対応する。

## Algorithm: 3-Tier Fallback

```
Tier 1: --keywords (CLI 強制指定)
  ↓ (未指定の場合)
Tier 2: frontmatter keywords/tags
  ↓ (未定義の場合)
Tier 3: 自動抽出 (英語 + 日本語)
```

### Tier 1: Forced Keywords

**条件**: `--keywords` CLI オプションが指定されている場合

```
Input:  --keywords "pr,review,security"
Output: ["pr", "review", "security"]
```

**処理**:
1. `splitCsv()` でカンマ区切り分割 + trim
2. `dedupePreserve()` で重複除去（出現順保持）
3. 先頭 18 件に切り詰め

### Tier 2: Frontmatter Keywords/Tags

**条件**: frontmatter に `keywords` または `tags` フィールドが存在する場合

**優先順位**: `keywords` → `tags`（最初にヒットしたものを使用）

**入力形式の対応**:

| 形式 | 例 | 処理 |
|---|---|---|
| 配列 (長さ > 0) | `keywords: [a, b]` | `map(String)` → dedupe |
| 文字列 (非空) | `keywords: "a, b, c"` | `splitCsv()` → dedupe |
| 空配列 / 空文字列 | `keywords: []` | スキップ → 次の Tier |

### Tier 3: Auto-Extract

**条件**: Tier 1, 2 いずれも該当しない場合

**入力テキストの収集**:

```
baseText = description + "\n" + headings + "\n" + nameKebab + "\n" + name
```

- `headings`: `extractHeadings(skill.body)` — Markdown 見出しテキストの結合
- `nameKebab`: `safeKebab(skill.name)` — kebab-case 変換後の名前

**トークナイズ**:

1. **英語トークン** (`tokenizeEnglish(baseText)`):
   - 小文字化
   - `[^a-z0-9]+` で分割
   - 2文字未満のトークンを除外
   - ストップワードを除外 (45語)
   - 出現頻度 Top 10 を抽出 (`topKFrequent`)

2. **日本語トークン** (`tokenizeJapaneseCandidates(headingText)`):
   - 正規表現: `[一-龠々〆ヵヶぁ-ゖァ-ヺー]{2,12}`
   - 漢字、ひらがな、カタカナの連続 (2-12文字)
   - 出現頻度 Top 6 を抽出

**候補のマージ順序**:

```
candidates = [
  nameKebab,          // e.g., "my-skill"
  ...nameParts,       // e.g., ["my", "skill"]
  ...enTop,           // Top 10 English tokens
  ...jpTop,           // Top 6 Japanese tokens
  `/${nameKebab}`,    // e.g., "/my-skill"
]
```

**最終処理**:
1. `dedupePreserve()` — 重複除去（出現順保持）
2. `.slice(0, 18)` — 最大 18 件に制限

## Component Functions

### extractHeadings(mdBody)

Markdown 本文から見出し行を抽出する。

- パターン: `^\s{0,3}#{1,6}\s+\S` (ATX heading, インデント 0-3)
- 見出しマーカー (`#`) とスペースを除去
- 改行で結合して返す

### tokenizeEnglish(text)

英語テキストをトークン化する。

1. 小文字化
2. `[^a-z0-9]+` で分割（非英数字で区切り）
3. フィルタ: 長さ 2 未満を除外
4. フィルタ: ストップワード (45語) を除外

### tokenizeJapaneseCandidates(text)

日本語文字列候補を抽出する。

- 正規表現: `/[一-龠々〆ヵヶぁ-ゖァ-ヺー]{2,12}/g`
- 対応文字種: CJK統合漢字、ひらがな、カタカナ、長音記号
- 最短 2 文字、最長 12 文字
- マッチなし → 空配列

### topKFrequent(tokens, k)

トークンの出現頻度で上位 k 件を返す。

- `Map<string, number>` で頻度カウント
- ソート: 頻度降順 → 同頻度はアルファベット昇順
- 先頭 k 件をスライス

### dedupePreserve(items)

重複を除去し、最初の出現順序を保持する。

- `Set` で既出チェック
- 各要素を `trim()`
- 空文字列はスキップ

### splitCsv(s)

カンマ区切り文字列をパースする。

- `,` で分割
- 各要素を `trim()`
- 空文字列をフィルタ

## Stopwords

45語の英語ストップワード:

```
the, a, an, and, or, to, of, in, on, for, with, without, by,
is, are, be, as, at, from, that, this, it, you, your, we, our,
can, should, must, may, might, will, not, do, does, did, done,
use, using, used
```

## Constraints

| 制約 | 値 | 理由 |
|---|---|---|
| 最大キーワード数 | 18 | Power アクティベーションの精度とノイズのバランス |
| 英語トップ K | 10 | 頻出トークンを十分にカバー |
| 日本語トップ K | 6 | 補助的な位置づけ |
| 最短トークン長 (EN) | 2 | 1文字トークンはノイズが多い |
| 日本語シーケンス長 | 2-12 | 1文字は助詞等、13文字超は文 |

## Examples

### Example 1: Auto-Extract (英語)

```yaml
---
name: pr-review
description: Automated code review for pull requests
---
# Workflow
## Review Checklist
## Security Scan
```

Result: `["pr-review", "pr", "review", "automated", "code", "pull", "requests", "checklist", "security", "scan", ...]`

### Example 2: Auto-Extract (日本語)

```yaml
---
name: design-review
description: 設計書レビュー
---
# 設計レビュー手順
## チェックリスト
## セキュリティ確認
```

Result: `["design-review", "design", "review", ..., "設計レビュー", "チェックリスト", "セキュリティ", ...]`

### Example 3: Forced Override

```bash
askp convert ./skill ./power --keywords "ci,cd,deploy"
```

Result: `["ci", "cd", "deploy"]` (frontmatter と自動抽出は無視)
