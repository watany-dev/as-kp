use worker::*;

use crate::models::request::WhisperInput;
use crate::models::response::{ErrorResponse, TranscribeResponse, WhisperOutput};

const MAX_AUDIO_SIZE: usize = 25 * 1024 * 1024; // 25 MB
const WHISPER_MODEL: &str = "@cf/openai/whisper";

pub fn validate_audio(bytes: &[u8]) -> std::result::Result<(), (&str, &str)> {
    if bytes.is_empty() {
        return Err(("Audio data is empty", "EMPTY_AUDIO"));
    }
    if bytes.len() > MAX_AUDIO_SIZE {
        return Err(("Audio exceeds 25MB limit", "AUDIO_TOO_LARGE"));
    }
    Ok(())
}

pub async fn handle(req: Request, ctx: RouteContext<()>) -> Result<Response> {
    let chunk_index: u32 = req
        .headers()
        .get("X-Chunk-Index")
        .ok()
        .flatten()
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);

    let language = req
        .headers()
        .get("X-Source-Language")
        .ok()
        .flatten();

    let mut req = req;
    let audio_bytes = req.bytes().await.map_err(|e| {
        Error::RustError(format!("Failed to read request body: {e}"))
    })?;

    if let Err((message, code)) = validate_audio(&audio_bytes) {
        let err = ErrorResponse::new(message, code);
        return Response::from_json(&err).map(|r| r.with_status(400));
    }

    let input = WhisperInput::from_audio_bytes(audio_bytes, language);

    let ai = ctx.env.ai("AI").map_err(|e| {
        Error::RustError(format!("Failed to get AI binding: {e}"))
    })?;

    let output: WhisperOutput = ai.run(WHISPER_MODEL, &input).await.map_err(|e| {
        let err = ErrorResponse::new(
            format!("Workers AI call failed: {e}"),
            "AI_CALL_FAILED",
        );
        Error::RustError(serde_json::to_string(&err).unwrap_or_default())
    })?;

    let response = TranscribeResponse {
        success: true,
        text: output.text,
        chunk_index,
        word_count: output.word_count,
        words: output.words,
    };

    Response::from_json(&response)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_empty_audio() {
        let result = validate_audio(&[]);
        assert!(result.is_err());
        let (msg, code) = result.unwrap_err();
        assert_eq!(code, "EMPTY_AUDIO");
        assert!(msg.contains("empty"));
    }

    #[test]
    fn validate_oversized_audio() {
        let big = vec![0u8; MAX_AUDIO_SIZE + 1];
        let result = validate_audio(&big);
        assert!(result.is_err());
        let (_, code) = result.unwrap_err();
        assert_eq!(code, "AUDIO_TOO_LARGE");
    }

    #[test]
    fn validate_normal_audio() {
        let result = validate_audio(&[1, 2, 3]);
        assert!(result.is_ok());
    }
}
