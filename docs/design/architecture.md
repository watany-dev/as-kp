# Architecture Design

askp のモジュール構成、技術選定、テスト戦略の設計書。

## Status

- Version: 0.1.0
- Last updated: 2026-02-28

## Module Composition

```
src/
├── types.ts       # 型定義 (SkillDoc, ConvertOptions, WalkFile, Json)
├── helpers.ts     # 純粋関数 (副作用なし, I/O なし)
├── converter.ts   # ファイル I/O 操作 (変換コアロジック)
├── cli.ts         # CLI エントリポイント (Commander ラッパー)
└── index.ts       # バレルエクスポート (ライブラリ用)
```

### 責務の分離

| Module | 責務 | I/O | テスト方法 |
|---|---|---|---|
| `types.ts` | 型定義のみ | なし | 型チェックで検証 |
| `helpers.ts` | 文字列変換、トークナイズ、キーワード抽出 | なし | 単純な入出力テスト |
| `converter.ts` | ファイル読み書き、ディレクトリ操作、変換パイプライン | あり | 一時ディレクトリを使用 |
| `cli.ts` | コマンドライン引数解析、エラー出力 | あり | カバレッジ除外 |
| `index.ts` | re-export のみ | なし | カバレッジ除外 |

### 依存関係グラフ

```
cli.ts
  ├── converter.ts
  │     └── helpers.ts
  │           └── types.ts
  └── helpers.ts (splitCsv のみ)

index.ts
  ├── converter.ts (5 exports)
  ├── helpers.ts   (10 exports)
  └── types.ts     (4 type exports)
```

## Type Definitions

### SkillDoc

```typescript
type SkillDoc = {
  name: string;          // スキル名 (fallback: ディレクトリ名)
  description: string;   // 説明文 (fallback: デフォルトメッセージ)
  body: string;          // SKILL.md の本文 (frontmatter 除去後)
  rawFrontmatter: Json;  // パース済み frontmatter (生データ)
};
```

### ConvertOptions

```typescript
type ConvertOptions = {
  overwrite: boolean;                   // 既存出力の上書き
  dryRun: boolean;                      // ファイル書き込みスキップ
  noResources: boolean;                 // リソースコピースキップ
  keywordsForced?: string[] | undefined; // 強制キーワード
  mcpTemplate?: string | undefined;     // mcp.json テンプレートパス
};
```

### WalkFile

```typescript
type WalkFile = {
  absPath: string;  // 絶対パス
  relPath: string;  // ルートからの相対パス
};
```

## Technology Selection

### Runtime: Bun

| 選定理由 | 詳細 |
|---|---|
| 高速な起動 | CLI ツールとして瞬時に起動 |
| TypeScript ネイティブ | トランスパイル不要で開発効率向上 |
| npm 互換 | 既存の npm エコシステムをそのまま活用 |
| ビルトイン機能 | テスト、バンドル、パッケージ管理を統合 |

### CLI Framework: Commander

| 選定理由 | 詳細 |
|---|---|
| 成熟度 | npm で最も広く使われる CLI フレームワーク |
| 軽量 | 最小限の API で必要十分 |
| サブコマンド | `askp convert` のようなサブコマンド構成に対応 |
| 型安全性 | TypeScript 型定義が充実 |

### Frontmatter Parser: gray-matter

| 選定理由 | 詳細 |
|---|---|
| 実績 | Hugo, Gatsby 等で広く採用 |
| YAML 対応 | YAML frontmatter の標準的なパーサー |
| body 分離 | frontmatter と本文を自動分離 |

### YAML Generator: yaml

| 選定理由 | 詳細 |
|---|---|
| YAML 1.2 準拠 | 最新仕様に対応 |
| 出力品質 | 読みやすい YAML を生成 |
| gray-matter との棲み分け | 読み取り = gray-matter、生成 = yaml |

### File Operations: fs-extra

| 選定理由 | 詳細 |
|---|---|
| ensureDir | ディレクトリの再帰作成 |
| remove | ディレクトリの再帰削除 |
| copyFile | ファイルコピー |

## CLI Design

### Command Structure

```
askp convert <skillDir> <powerDir> [options]
```

単一コマンド構成。将来のサブコマンド追加に対応可能な設計。

### Options

| Option | Type | Default | 説明 |
|---|---|---|---|
| `--overwrite` | boolean | `false` | 出力先が存在する場合に上書き |
| `--dry-run` | boolean | `false` | ファイル書き込みをスキップ |
| `--keywords <csv>` | string | `""` | キーワードの強制指定 (CSV) |
| `--mcp-template <path>` | string | `""` | mcp.json テンプレートパス |
| `--no-resources` | boolean | (negated) | リソースファイルのコピーをスキップ |

### Version Management

`package.json` から `createRequire` を使用して動的に読み取り。ハードコードによるバージョン不整合を防止。

### Error Handling

CLI レベルでは `main().catch()` で全エラーをキャッチし、`stderr` に出力して `exit(1)` で終了。`instanceof Error` による型ガードで安全にスタックトレースを取得。

## Test Strategy

### Coverage Target

| Metric | Target | Actual |
|---|---|---|
| Statements | 95% | 100% |
| Branches | 95% | 100% |
| Functions | 95% | 100% |
| Lines | 95% | 100% |

### Test Structure

| File | 対象 | テスト数 | 方式 |
|---|---|---|---|
| `helpers.test.ts` | `helpers.ts` | 40 | 純粋関数テスト |
| `converter.test.ts` | `converter.ts` | 29 | 一時ディレクトリを使用した I/O テスト |

### Coverage Exclusions

| File | 理由 |
|---|---|
| `cli.ts` | 薄いラッパー、Commander の引数パースのみ |
| `index.ts` | re-export のみ |
| `types.ts` | 型定義のみ（ランタイムコードなし） |

### Testing Principles

1. **helpers.ts** — 入力→出力のみテスト。ファイルシステム不要
2. **converter.ts** — `beforeEach` で一時ディレクトリ作成、`afterEach` で削除
3. **Edge Cases** — 空文字列、日本語、フォールバック、オプション組み合わせ
4. **Error Paths** — 全エラー条件のテスト（SKILL.md 不在、出力先既存、mcp-template 不在、パス検証）

## Build Pipeline

### Local CI (`bun run ci`)

```
1. lint          — oxlint (--deny-warnings)
2. format:check  — Biome (100-char, 2-space indent)
3. check         — tsc --noEmit (strict + 追加オプション)
4. dead-code     — knip (未使用エクスポート検出)
5. audit         — bun audit (脆弱性チェック)
6. test:coverage — vitest (95% threshold)
7. build         — tsc + cli.js → cli.mjs rename + chmod
```

### GitHub Actions CI

5 ジョブ並列実行:

| Job | Steps |
|---|---|
| `lint` | oxlint + Biome |
| `typecheck` | tsc --noEmit |
| `security` | knip + bun audit |
| `test` | vitest with coverage |
| `build` | tsc build |

### Publish Pipeline

```
git tag vX.Y.Z → GitHub Actions:
  1. validate  — タグと package.json のバージョン一致確認
  2. build-test — ビルド + テスト
  3. publish   — npm publish --provenance (OIDC)
```

## Security Considerations

### Supply Chain

- GitHub Actions のアクション参照は SHA ピン留め
- `persist-credentials: false` で認証情報の漏洩を防止
- `permissions: {}` でデフォルト権限を最小化
- npm publish は OIDC Trusted Publishing (トークン不要)

### Input Validation

- パストラバーサル防止: `skillDir` と `powerDir` の相互包含チェック
- 同一ディレクトリ指定の禁止
- ファイルシステム操作前にパスを `path.resolve()` で正規化

### Dependency Security

- `bun audit` による定期的な脆弱性チェック
- 最小限の依存関係 (4 runtime dependencies)
- `--frozen-lockfile` による再現可能なインストール

## Future Considerations

- 複数 SKILL.md の一括変換 (batch mode)
- Power → Skill 逆変換
- カスタム POWER.md テンプレート
- プラグインアーキテクチャによる変換パイプラインの拡張
