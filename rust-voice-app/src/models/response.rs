use serde::{Deserialize, Serialize};

#[derive(Deserialize, Serialize, Debug, Clone)]
pub struct WordTimestamp {
    pub word: String,
    pub start: f64,
    pub end: f64,
}

#[derive(Deserialize, Debug)]
pub struct WhisperOutput {
    pub text: String,

    #[serde(default)]
    pub word_count: Option<u32>,

    #[serde(default)]
    pub words: Option<Vec<WordTimestamp>>,

    #[serde(default)]
    #[allow(dead_code)]
    pub vtt: Option<String>,
}

#[derive(Serialize, Debug)]
pub struct TranscribeResponse {
    pub success: bool,
    pub text: String,
    pub chunk_index: u32,

    #[serde(skip_serializing_if = "Option::is_none")]
    pub word_count: Option<u32>,

    #[serde(skip_serializing_if = "Option::is_none")]
    pub words: Option<Vec<WordTimestamp>>,
}

#[derive(Serialize, Debug)]
pub struct ErrorResponse {
    pub success: bool,
    pub error: String,
    pub code: String,
}

impl ErrorResponse {
    pub fn new(message: impl Into<String>, code: impl Into<String>) -> Self {
        Self {
            success: false,
            error: message.into(),
            code: code.into(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deserialize_whisper_output_minimal() {
        let json = r#"{"text":"hello","word_count":1}"#;
        let output: WhisperOutput = serde_json::from_str(json).unwrap();
        assert_eq!(output.text, "hello");
        assert_eq!(output.word_count, Some(1));
        assert!(output.words.is_none());
    }

    #[test]
    fn deserialize_whisper_output_with_words() {
        let json = r#"{"text":"hello","words":[{"word":"hello","start":0.0,"end":0.5}]}"#;
        let output: WhisperOutput = serde_json::from_str(json).unwrap();
        assert_eq!(output.words.as_ref().unwrap().len(), 1);
        assert_eq!(output.words.as_ref().unwrap()[0].word, "hello");
    }

    #[test]
    fn error_response_new() {
        let err = ErrorResponse::new("test error", "TEST_CODE");
        assert!(!err.success);
        assert_eq!(err.error, "test error");
        assert_eq!(err.code, "TEST_CODE");
    }
}
