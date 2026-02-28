use serde::Serialize;

#[derive(Serialize, Debug)]
pub struct WhisperInput {
    pub audio: Vec<u8>,

    #[serde(skip_serializing_if = "Option::is_none")]
    pub task: Option<String>,

    #[serde(skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,

    #[serde(skip_serializing_if = "Option::is_none")]
    pub vad_filter: Option<bool>,

    #[serde(skip_serializing_if = "Option::is_none")]
    pub condition_on_previous_text: Option<bool>,
}

impl WhisperInput {
    pub fn from_audio_bytes(audio: Vec<u8>, language: Option<String>) -> Self {
        Self {
            audio,
            task: Some("transcribe".to_string()),
            language,
            vad_filter: Some(true),
            condition_on_previous_text: Some(false),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serialize_with_language() {
        let input = WhisperInput::from_audio_bytes(vec![1, 2, 3], Some("ja".to_string()));
        let json = serde_json::to_value(&input).unwrap();
        assert_eq!(json["task"], "transcribe");
        assert_eq!(json["language"], "ja");
        assert_eq!(json["vad_filter"], true);
        assert_eq!(json["condition_on_previous_text"], false);
        assert_eq!(json["audio"], serde_json::json!([1, 2, 3]));
    }

    #[test]
    fn serialize_without_language() {
        let input = WhisperInput::from_audio_bytes(vec![1, 2, 3], None);
        let json = serde_json::to_value(&input).unwrap();
        assert!(json.get("language").is_none());
    }
}
