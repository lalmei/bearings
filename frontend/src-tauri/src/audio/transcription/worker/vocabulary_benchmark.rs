//! Run only on explicitly supplied synthetic fixtures. This exercises the
//! worker dispatch and model decoding, bypassing device capture and VAD.
use super::{transcribe_live_samples, TranscriptionEngine};
use crate::audio::transcription::vocabulary::LiveVocabulary;
use std::{path::PathBuf, sync::Arc};

#[derive(serde::Deserialize)]
struct Fixture {
    id: String,
    terms: Vec<String>,
}

#[tokio::test]
#[ignore = "requires local models and the synthetic speech fixture directory"]
async fn live_vocabulary_benchmark() {
    let models = PathBuf::from(std::env::var_os("BEARINGS_WHISPER_MODEL_DIR").unwrap());
    let dir = PathBuf::from(std::env::var_os("BEARINGS_SPEECH_FIXTURES").unwrap());
    let fixtures: Vec<Fixture> =
        serde_json::from_slice(&std::fs::read(dir.join("fixtures.json")).unwrap()).unwrap();
    assert!(!fixtures.is_empty());
    let parakeet =
        crate::parakeet_engine::ParakeetEngine::new_with_models_dir(Some(models.clone())).unwrap();
    parakeet.discover_models().await.unwrap();
    parakeet
        .load_model("parakeet-tdt-0.6b-v3-int8")
        .await
        .unwrap();
    let whisper = crate::whisper_engine::WhisperEngine::new_with_models_dir(Some(models)).unwrap();
    whisper.discover_models().await.unwrap();
    whisper.load_model("large-v3-q5_0").await.unwrap();
    for engine in [
        TranscriptionEngine::Parakeet(Arc::new(parakeet)),
        TranscriptionEngine::Whisper(Arc::new(whisper)),
    ] {
        let session = LiveVocabulary::default();
        let worker = session.subscribe();
        for fixture in &fixtures {
            assert!(fixture
                .id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "-_".contains(c)));
            let path = dir.join("audio").join(format!("{}.wav", fixture.id));
            let samples = crate::audio::decoder::decode_audio_file(&path)
                .unwrap()
                .to_whisper_format();
            for enabled in [false, true] {
                session.update(if enabled {
                    fixture.terms.clone()
                } else {
                    vec![]
                });
                let hints = worker.borrow().clone();
                let (text, _, _) = transcribe_live_samples(&engine, samples.clone(), &hints)
                    .await
                    .unwrap();
                if enabled && matches!(fixture.id.as_str(), "negative" | "homophone" | "silent") {
                    assert!(hints.terms.iter().all(|term| !text.contains(term)));
                }
                println!(
                    "BENCH {}",
                    serde_json::json!({
                        "engine": engine.provider_name(), "id": fixture.id, "enabled": enabled, "text": text,
                    })
                );
            }
        }
    }
}
