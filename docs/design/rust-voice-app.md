# Rust リアルタイム音声文字起こしアプリ設計書

## Context

ブラウザのマイクからリアルタイムで音声を文字起こしするWebアプリを構築する。Rustで書いたバックエンドをCloudflare Workers (WASM) にデプロイし、Cloudflare Workers AI (Whisper) で音声認識を行う。フロントエンドは静的HTML + Vanilla JSで構成する。

### スコープ

**実装する**:
- ブラウザマイクからのリアルタイム音声キャプチャ
- 4秒チャンク単位でのWhisper文字起こし
- 文字起こし結果のリアルタイム表示
- 日本語・英語の文字起こし対応（Whisperの言語自動検出を利用）
- 録音開始/停止/クリア操作

**実装しない (v1スコープ外)**:
- ユーザー認証・ログイン機能
- 文字起こし結果の永続化・履歴保存 (DB/KV不使用)
- オフライン対応 (Service Worker)
- 複数話者の識別 (Speaker Diarization)
- 文字起こし結果の編集・エクスポート機能
- カスタムドメイン設定 (workers.devサブドメインで運用)

## 前提条件・環境要件

### 開発環境
- Rust stable (wasm32-unknown-unknown target)
- wrangler CLI (npm install -g wrangler)
- Cloudflareアカウント (Workers AI有効化済み)
- Node.js >=18 (wranglerの実行に必要)

### 動作環境 (ブラウザ)
- MediaRecorder API対応: Chrome 49+, Firefox 25+, Safari 14.3+, Edge 79+
- getUserMedia (HTTPS必須): 全モダンブラウザ、localhost例外あり
- ES2020+: async/await, optional chaining

### Cloudflare制約
- Workers CPU時間: 10ms (free) / 30ms (paid)。ただしWorkers AI呼び出しは非カウント
- Workers AIリクエスト: 10,000 neurons/日 (free)、有料プランで拡張
- リクエストボディ上限: 100MB (Workers)。本アプリは25MBで制限
- Whisper入力上限: 30秒の音声 (本アプリは4秒チャンクなので十分)

## アーキテクチャ概要

```
Browser (Mic → MediaRecorder → 4秒チャンク)
    ↓ POST /api/transcribe (raw audio bytes)
Cloudflare Workers (Rust/WASM)
    ↓ Workers AI binding
@cf/openai/whisper (文字起こし)
    ↓ JSON response
Browser (テキスト表示エリアに追記)
```

**方式**: チャンクドREST (WebSocketではなく逐次POST)
- `workers-rs`のWebSocket対応が不安定なため、RESTが実用的
- HTTP/2接続再利用でオーバーヘッドを軽減
- 各リクエストがステートレスでWorkersのモデルに適合

## プロジェクト構成

```
rust-voice-app/
├── Cargo.toml                # Rust依存関係 + WASMサイズ最適化
├── wrangler.toml             # Workers設定 + AI binding + 静的アセット
├── .cargo/config.toml        # wasm32-unknown-unknown target
├── rust-toolchain.toml       # stable + wasm target
├── .gitignore
├── src/
│   ├── lib.rs                # エントリポイント: Router + #[event(fetch)]
│   ├── handlers/
│   │   ├── mod.rs
│   │   ├── transcribe.rs     # POST /api/transcribe ハンドラ
│   │   └── health.rs         # GET /health
│   ├── models/
│   │   ├── mod.rs
│   │   ├── request.rs        # WhisperInput構造体
│   │   └── response.rs       # TranscribeResponse, ErrorResponse
│   └── middleware/
│       ├── mod.rs
│       └── cors.rs           # CORSヘッダー付与
└── public/                   # 静的アセット (Workers Assetsで配信)
    ├── index.html            # メインページ
    ├── style.css             # スタイル
    └── app.js                # AudioCapture, TranscriptionClient, UIController
```

## API設計

### `POST /api/transcribe`

**Request**:
```
POST /api/transcribe HTTP/1.1
Content-Type: application/octet-stream
X-Chunk-Index: 0                    # u32, 順序管理 (デフォルト: 0)
X-Source-Language: ja                # ISO 639-1, 任意 (省略時: Whisper自動検出)

<raw audio bytes: WebM/Opus, 通常 ~32KB/4秒>
```

**成功応答 (200)**:
```json
{
  "success": true,
  "text": "こんにちは、本日は天気が良いですね。",
  "chunk_index": 0,
  "word_count": 8,
  "words": [
    { "word": "こんにちは", "start": 0.0, "end": 0.82 },
    { "word": "本日は", "start": 0.92, "end": 1.31 }
  ]
}
```

**エラー応答 (400/500)**: 全エラーは統一フォーマット
```json
{
  "success": false,
  "error": "Audio data is empty",
  "code": "EMPTY_AUDIO"
}
```

**エラーコード一覧**:

| HTTP Status | code | 条件 |
|-------------|------|------|
| 400 | `EMPTY_AUDIO` | body が空 |
| 400 | `AUDIO_TOO_LARGE` | body > 25MB |
| 400 | `INVALID_CHUNK_INDEX` | X-Chunk-Indexが不正な値 |
| 500 | `AI_CALL_FAILED` | Workers AI呼び出し失敗 |
| 500 | `INTERNAL_ERROR` | 予期しないエラー |

### `GET /health`
```json
{ "status": "ok", "model": "@cf/openai/whisper" }
```

### `OPTIONS /api/*`
CORSプリフライト。レスポンスヘッダー:
```
Access-Control-Allow-Origin: *
Access-Control-Allow-Methods: POST, OPTIONS
Access-Control-Allow-Headers: Content-Type, X-Chunk-Index, X-Source-Language
Access-Control-Max-Age: 86400
```

### `GET /` (静的ファイル)
`wrangler.toml`の`[assets]`設定でpublic/から自動配信。Rustハンドラ不要。

## 内部アーキテクチャ詳細

### モジュール依存関係

```
lib.rs (エントリポイント)
  ├── handlers/transcribe.rs ← models/request.rs, models/response.rs
  ├── handlers/health.rs
  └── middleware/cors.rs
```

依存の方向: `lib.rs` → `handlers/*` → `models/*`。`middleware`は`lib.rs`から直接利用。循環依存なし。

### Rust型定義

```rust
// models/request.rs
#[derive(Serialize)]
pub struct WhisperInput {
    pub audio: Vec<u8>,                          // 生の音声バイト列
    pub task: Option<String>,                    // "transcribe" (固定)
    pub language: Option<String>,                // ISO 639-1 ("ja", "en", etc.)
    pub vad_filter: Option<bool>,                // true: 無音区間をスキップ
    pub condition_on_previous_text: Option<bool>, // false: ハルシネーション防止
}

// models/response.rs
#[derive(Deserialize)]
pub struct WhisperOutput {
    pub text: String,                      // 文字起こし結果
    pub word_count: Option<u32>,           // 単語数
    pub words: Option<Vec<WordTimestamp>>,  // 単語レベルタイムスタンプ
    pub vtt: Option<String>,              // WebVTT形式 (未使用)
}

#[derive(Deserialize, Serialize)]
pub struct WordTimestamp {
    pub word: String,
    pub start: f64,  // 秒
    pub end: f64,    // 秒
}

#[derive(Serialize)]
pub struct TranscribeResponse {
    pub success: bool,
    pub text: String,
    pub chunk_index: u32,
    pub word_count: Option<u32>,
    pub words: Option<Vec<WordTimestamp>>,
}

#[derive(Serialize)]
pub struct ErrorResponse {
    pub success: bool,  // 常にfalse
    pub error: String,
    pub code: String,   // EMPTY_AUDIO, AUDIO_TOO_LARGE, etc.
}
```

### リクエスト処理フロー (transcribe.rs)

```
Request着信
  │
  ├─ 1. ヘッダー解析
  │     X-Chunk-Index → u32 (デフォルト 0)
  │     X-Source-Language → Option<String>
  │
  ├─ 2. ボディ読み込み
  │     req.bytes().await → Vec<u8>
  │
  ├─ 3. バリデーション
  │     ├─ 空? → 400 EMPTY_AUDIO
  │     └─ >25MB? → 400 AUDIO_TOO_LARGE
  │
  ├─ 4. WhisperInput構築
  │     WhisperInput::from_audio_bytes(bytes, language)
  │     task="transcribe", vad_filter=true, condition_on_previous_text=false
  │
  ├─ 5. Workers AI呼び出し
  │     env.ai("AI")?.run("@cf/openai/whisper", &input).await
  │     └─ 失敗? → 500 AI_CALL_FAILED
  │
  └─ 6. レスポンス構築
        WhisperOutput → TranscribeResponse (JSON)
```

## フロントエンド詳細設計

### UIワイヤーフレーム

```
+--------------------------------------------------+
|  Voice Transcribe                                |
+--------------------------------------------------+
|                                                  |
|  [ Start ] [ Stop ] [ Clear ]    Lang: [auto v]  |
|                                                  |
|  Status: ● Recording (chunk #3)                  |
|  Audio: |||||||||------  (level meter)           |
|                                                  |
+--------------------------------------------------+
|                                                  |
|  Transcript:                                     |
|  ┌──────────────────────────────────────────────┐|
|  │ こんにちは、本日はリアルタイム文字起こしの   │|
|  │ テストを行っています。音声がテキストに変換   │|
|  │ されてここに表示されます。                   │|
|  │                                              │|
|  │                              ▼ (auto scroll) │|
|  └──────────────────────────────────────────────┘|
|                                                  |
|  Chunks: 3 sent / 3 done   Latency: ~1.2s avg   |
+--------------------------------------------------+
```

### アプリケーション状態遷移

```
[idle] --Start押下--> [requesting_mic]
  ^                        |
  |                   許可 / 拒否
  |                   /         \
  |          [recording]    [error]
  |            |      |
  |    ondataavailable  Stop押下
  |            |      |
  |     [processing]  [stopping]
  |       (チャンク送信中)    |
  |            |         最終チャンク送信
  |            v              |
  |     [recording] <--------+
  |                   (送信完了)
  +---Clear押下---[idle]
```

状態一覧:
- **idle**: 初期状態。Start有効、Stop/Clear無効
- **requesting_mic**: マイク権限要求中。全ボタン無効
- **recording**: 録音中。Stop有効、Start無効
- **processing**: チャンク送信・文字起こし待ち (recording中のサブ状態)
- **stopping**: 最終チャンク処理中。全ボタン無効
- **error**: エラー発生。Start有効 (リトライ可)

### クラス設計とメソッドシグネチャ

```javascript
class AudioCapture {
  // プロパティ
  mediaStream: MediaStream | null
  recorder: MediaRecorder | null
  analyser: AnalyserNode | null        // 音声レベル取得用
  chunkIndex: number                   // 現在のチャンク番号
  onChunk: (blob: Blob, index: number) => void  // コールバック

  // メソッド
  async start(): Promise<void>         // getUserMedia → MediaRecorder.start(4000)
  stop(): void                         // MediaRecorder.stop() + track解放
  getAudioLevel(): number              // 0.0~1.0 の音声レベル (AnalyserNode経由)
  static isSupported(): boolean        // MediaRecorder対応チェック
  static getSupportedMimeType(): string | null  // "audio/webm;codecs=opus" > "audio/webm" > null
}

class TranscriptionClient {
  // プロパティ
  queue: Array<{blob: Blob, index: number}>
  processing: boolean
  lastWords: string[]                  // 前チャンク末尾の語 (重複除去用)
  stats: { sent: number, done: number, avgLatency: number }
  onResult: (text: string, index: number) => void  // コールバック
  onError: (error: string, index: number) => void  // コールバック

  // メソッド
  enqueue(blob: Blob, index: number): void         // キューに追加、processNext起動
  async processNext(): Promise<void>               // キューから1つ取り出しfetch送信
  deduplicateOverlap(newText: string, newWords?: WordTimestamp[]): string  // 重複語除去
  reset(): void                                    // キュー・統計リセット
}

class UIController {
  // プロパティ
  state: 'idle' | 'requesting_mic' | 'recording' | 'stopping' | 'error'
  capture: AudioCapture
  client: TranscriptionClient
  levelAnimationId: number | null      // requestAnimationFrame ID

  // メソッド
  init(): void                         // DOM要素取得、イベントバインド、対応チェック
  onStartClick(): Promise<void>        // Start押下ハンドラ
  onStopClick(): void                  // Stop押下ハンドラ
  onClearClick(): void                 // Clear押下ハンドラ
  updateButtonStates(): void           // 状態に応じたボタン有効/無効制御
  appendTranscript(text: string): void // 文字起こし結果を表示エリアに追記
  showError(message: string): void     // エラーメッセージ表示
  updateStats(): void                  // チャンク数・レイテンシ表示更新
  startLevelMeter(): void              // 音声レベルメーター描画開始
  stopLevelMeter(): void               // 音声レベルメーター描画停止
}
```

### イベントフロー

```
[Start押下]
  → UIController.onStartClick()
    → state = 'requesting_mic'
    → updateButtonStates() (全無効)
    → AudioCapture.start()
      → getUserMedia({audio: {channelCount:1, sampleRate:16000}})
        → 成功: state = 'recording', updateButtonStates()
        → 失敗: state = 'error', showError()
      → MediaRecorder.start(4000)
      → startLevelMeter()

[4秒経過: ondataavailable]
  → AudioCapture.onChunk(blob, index)
    → TranscriptionClient.enqueue(blob, index)
      → processNext()
        → fetch('/api/transcribe', {body: blob, headers: {...}})
          → 成功: deduplicateOverlap(text) → onResult(text)
            → UIController.appendTranscript(text)
            → UIController.updateStats()
          → 失敗: onError(msg) → UIController.showError(msg)

[Stop押下]
  → UIController.onStopClick()
    → state = 'stopping'
    → AudioCapture.stop()
      → 最終ondataavailable発火 → enqueue → processNext
      → 全チャンク完了後: state = 'idle', updateButtonStates()
    → stopLevelMeter()
```

### 重複語除去アルゴリズム

チャンク境界で単語が分割される問題への対処:

```
チャンクK:   "本日は天気が良い"
チャンクK+1: "良いですね明日は"
              ↑ 重複

アルゴリズム:
1. チャンクKの末尾3語を保持: lastWords = ["天気が", "良い"]
2. チャンクK+1の先頭3語を取得: headWords = ["良い", "ですね", "明日は"]
3. lastWordsとheadWordsの最長共通接尾辞/接頭辞を検出
4. 一致部分をチャンクK+1から除去: "ですね明日は"
5. 一致なしの場合はそのまま結合

注意: 日本語はスペース区切りでないため、Whisperの words[] 配列
(単語タイムスタンプ)を使って単語境界を判定する。
words[]が返らない場合は文字列レベルで末尾/先頭の部分一致を試みる。
```

## 主要な技術的判断

| 判断事項 | 選択 | 理由 |
|---------|------|------|
| 通信方式 | チャンクドREST | workers-rsのWS対応が不安定、ステートレスがWorkersに適合 |
| チャンク長 | 4秒 | Whisperの精度(短すぎ×)とリアルタイム性(長すぎ×)のバランス |
| 音声送信形式 | raw binary | Base64比で33%小さい、Blob→fetchが自然 |
| 静的配信 | Workers Assets | 単一デプロイ、CORS不要、開発体験がシンプル |
| Whisperモデル | @cf/openai/whisper | 高速・低コスト、4秒チャンクなら精度十分 |
| チャンク処理 | 逐次処理(並列不可) | テキスト順序を保証 |
| condition_on_previous_text | false | 短いチャンクでのハルシネーションループ防止 |

## エッジケース・異常系

| 状況 | 検出方法 | 対処 |
|------|---------|------|
| マイク権限拒否 | `getUserMedia` reject | UIにエラー表示「マイクへのアクセスを許可してください」、Start無効化 |
| MediaRecorder非対応ブラウザ | `typeof MediaRecorder === 'undefined'` | UIに非対応メッセージ表示、フォールバックなし |
| WebM/Opus非対応 | `MediaRecorder.isTypeSupported()` false | `audio/webm`にフォールバック、それも非対応ならエラー表示 |
| ネットワーク切断 (録音中) | `fetch` reject / `navigator.onLine` | チャンクをキューに保持、再接続時に再送。5チャンク溜まったら古いものを破棄し警告表示 |
| Workers AIレート制限 | HTTP 429応答 | 指数バックオフ(1s, 2s, 4s)でリトライ、3回失敗で該当チャンクスキップ |
| Workers AIタイムアウト | HTTP 524 or fetch timeout | 該当チャンクをスキップ、次チャンクの処理を継続 |
| 空の音声チャンク (無音) | バックエンドで空バイト列検出 | 400エラーを返す。フロントエンドではAnalyserNodeで無音検出し送信スキップも検討 |
| 25MB超の音声データ | バックエンドでサイズチェック | 400エラー。4秒WebM/Opusは通常~32KBなので実質発生しない |
| HTTPS未使用 (本番) | `getUserMedia`は安全なコンテキスト必須 | Cloudflare Workersは標準でHTTPS提供。ローカルはlocalhost例外 |
| 録音中にタブバックグラウンド化 | `visibilitychange`イベント | タイマー精度低下の可能性あり。警告表示のみ、録音は継続 |
| 長時間録音 (>10分) | チャンク数カウント | メモリ蓄積防止: 表示テキストは保持するがBlob参照は送信後に解放。キューは最大5チャンク |
| iOS Safari | `MediaRecorder`対応はiOS 14.3+ | `isSupported()`チェック。非対応時はエラー表示。`audio/mp4`をフォールバックMIMEとして検討 |
| 同一ユーザーが複数タブで録音 | 制御なし (Workers側はステートレス) | 各タブ独立動作。干渉なし。Workers AIへの並行リクエストはCloudflare側でレート管理 |
| Workers AI無料枠超過 | HTTP 429 + quota exceeded | フロントエンドに「利用制限に達しました」表示。リトライしない |

## テスト戦略

### テストディレクトリ構成

```
rust-voice-app/
├── src/
│   ├── models/
│   │   ├── request.rs      # #[cfg(test)] mod tests 含む
│   │   └── response.rs     # #[cfg(test)] mod tests 含む
│   └── handlers/
│       └── transcribe.rs   # #[cfg(test)] mod tests 含む (バリデーション関数テスト)
└── test-fixtures/
    ├── hello-ja.webm        # テスト用: 日本語音声 (~4秒)
    └── hello-en.webm        # テスト用: 英語音声 (~4秒)
```

### Rustユニットテスト (`cargo test`)

| テストケース | 入力 | 期待結果 |
|-------------|------|---------|
| `WhisperInput` シリアライズ | `from_audio_bytes(vec![1,2,3], Some("ja"))` | JSON に `task`, `language`, `vad_filter`, `condition_on_previous_text` が含まれる |
| `WhisperInput` 言語省略時 | `from_audio_bytes(vec![1,2,3], None)` | JSON に `language` キーが含まれない (`skip_serializing_if`) |
| `WhisperOutput` デシリアライズ | `{"text":"hello","word_count":1}` | `text="hello"`, `words=None` (デフォルト) |
| `WhisperOutput` words付き | `{"text":"hello","words":[{"word":"hello","start":0.0,"end":0.5}]}` | `words` に1要素 |
| `ErrorResponse` 生成 | `ErrorResponse::new("test", "TEST_CODE")` | `success=false`, `error="test"`, `code="TEST_CODE"` |
| バリデーション: 空データ | `validate_audio(&[])` | `Err(EMPTY_AUDIO)` |
| バリデーション: サイズ超過 | `validate_audio(&[0u8; 26_000_000])` | `Err(AUDIO_TOO_LARGE)` |
| バリデーション: 正常 | `validate_audio(&[1,2,3])` | `Ok(())` |

### 結合テスト (`wrangler dev` + curl)

```bash
# 1. ヘルスチェック
curl -s http://localhost:8787/health | jq .
# 期待: {"status":"ok","model":"@cf/openai/whisper"}

# 2. 正常系: 音声ファイル文字起こし
curl -s -X POST http://localhost:8787/api/transcribe \
  -H "Content-Type: application/octet-stream" \
  -H "X-Chunk-Index: 0" \
  -H "X-Source-Language: ja" \
  --data-binary @test-fixtures/hello-ja.webm | jq .
# 期待: {"success":true,"text":"...","chunk_index":0,...}

# 3. 異常系: 空ボディ
curl -s -X POST http://localhost:8787/api/transcribe \
  -H "Content-Type: application/octet-stream" | jq .
# 期待: {"success":false,"error":"Audio data is empty","code":"EMPTY_AUDIO"}

# 4. CORSプリフライト
curl -s -X OPTIONS http://localhost:8787/api/transcribe \
  -H "Origin: http://localhost:3000" -I
# 期待: Access-Control-Allow-Origin: * ヘッダーあり、204応答
```

### フロントエンド手動テスト

| テストケース | 手順 | 期待結果 |
|-------------|------|---------|
| 正常系 | Start押下→3文以上話す→Stop押下 | テキストが逐次表示される |
| マイク権限拒否 | Start押下→権限ダイアログで拒否 | エラーメッセージ表示、Startボタン有効のまま |
| ネットワーク切断 | 録音中にネットワーク切断→5秒後復旧 | 切断中のチャンクはキュー、復旧後再送 |
| ブラウザ非対応 | IE11/古いブラウザでアクセス | 「このブラウザは対応していません」表示 |
| Clear操作 | テキスト表示後にClear押下 | 表示エリアがクリアされる |

## 実装手順

### Phase 1: プロジェクト初期化
1. `rust-voice-app/`ディレクトリ作成
2. `Cargo.toml`作成 (worker 0.7, serde, serde_json, console_error_panic_hook)
3. `wrangler.toml`作成 (AI binding, build command, assets)
4. `.cargo/config.toml`, `rust-toolchain.toml`作成
5. `src/lib.rs`にミニマルなRouter (Hello World)
6. `public/index.html`にプレースホルダー
7. `.gitignore`作成 (target/, build/, node_modules/)

**完了基準**: `wrangler dev`でローカル起動し、ブラウザで`http://localhost:8787`にアクセスしてプレースホルダーHTMLが表示される

### Phase 2: バックエンドAPI実装
1. `src/models/request.rs` - `WhisperInput`構造体 (audio, task, language, vad_filter, condition_on_previous_text)
2. `src/models/response.rs` - `TranscribeResponse`, `ErrorResponse`, `WhisperOutput`, `WordTimestamp`
3. `src/handlers/transcribe.rs` - バリデーション → Workers AI呼び出し → JSON応答
4. `src/middleware/cors.rs` - CORS対応ヘッダー付与
5. `src/lib.rs`にルーティング結合

**完了基準**: `curl -X POST http://localhost:8787/api/transcribe --data-binary @test.webm`でJSON応答 (`{ success: true, text: "..." }`) が返る

### Phase 3: フロントエンド実装
1. `public/app.js` - 3つのクラス:
   - **AudioCapture**: `getUserMedia` + `MediaRecorder`(timeslice=4000ms, WebM/Opus)
   - **TranscriptionClient**: チャンクキュー管理、逐次fetch、重複語除去
   - **UIController**: DOM操作、ボタン制御、ステータス表示
2. `public/index.html` - コントロール部 + 文字起こし表示エリア + デバッグ領域
3. `public/style.css` - ダーク系テーマ、録音中インジケータ、レスポンシブ

**完了基準**: ブラウザでマイクに話しかけると、4秒ごとに文字起こし結果が画面に表示される

### Phase 4: 仕上げ
1. 音声レベル可視化 (AnalyserNode)
2. チャンク境界の重複語除去ロジック
3. エラーハンドリング・リトライ (指数バックオフ)
4. キューオーバーフロー保護 (5チャンク超で警告)
5. マイク権限拒否時・ブラウザ非対応時のエラーUI

**完了基準**: マイク権限拒否→エラー表示、ネットワーク切断→リトライ後スキップ、正常系で30秒以上の連続文字起こしが安定動作

## 主要ファイルの実装概要

### `Cargo.toml`
```toml
[package]
name = "voice-transcribe"
version = "0.1.0"
edition = "2021"

[lib]
crate-type = ["cdylib"]

[dependencies]
worker = "0.7"
serde = { version = "1", features = ["derive"] }
serde_json = "1"
console_error_panic_hook = "0.1"

[profile.release]
opt-level = "s"
lto = true
codegen-units = 1
strip = true
```

### `wrangler.toml`
```toml
name = "voice-transcribe"
main = "build/worker/shim.mjs"
compatibility_date = "2026-02-28"

[ai]
binding = "AI"

[build]
command = "cargo install -q worker-build && worker-build --release"

[assets]
directory = "./public"
```

### `src/handlers/transcribe.rs` (コアロジック)
1. ヘッダーからchunk_index, languageを取得
2. `req.bytes().await`で音声バイト列読み込み
3. バリデーション (空チェック, 25MBサイズ制限)
4. `WhisperInput::from_audio_bytes()`でAI入力構築
5. `env.ai("AI")?.run("@cf/openai/whisper", &input).await`
6. `TranscribeResponse`をJSON返却

### `public/app.js` (フロントエンドコア)
- **AudioCapture**: `MediaRecorder` + `ondataavailable`(4秒間隔)
- **TranscriptionClient**: fetch POSTキュー + 重複語除去ヒューリスティック
- **UIController**: Start/Stop/Clear ボタン、ステータス表示、文字起こし結果の追記

## 検証方法

```bash
# 1. ローカル開発サーバー起動
cd rust-voice-app && wrangler dev

# 2. ヘルスチェック
curl http://localhost:8787/health

# 3. 音声ファイルでAPIテスト
curl -X POST http://localhost:8787/api/transcribe \
  -H "Content-Type: application/octet-stream" \
  --data-binary @test-audio.webm

# 4. ブラウザでhttp://localhost:8787を開き、マイクで文字起こしテスト

# 5. デプロイ
wrangler deploy
```
