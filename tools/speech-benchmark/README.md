# Offline speech checks

Run from the workspace root on Apple silicon with Python 3.9+, a macOS 26+ SDK, installed US English SpeechTranscriber assets, and the two local models listed in [the benchmark test](../../frontend/src-tauri/src/audio/transcription/worker/vocabulary_benchmark.rs). The commands generate synthetic speech locally. They never open meetings or capture devices. Runner logs include recognized synthetic words. Keep personal recordings out of this directory.

```sh
set -e
results=$(mktemp -d)
export BEARINGS_SPEECH_FIXTURES="$PWD/tools/speech-benchmark"
export BEARINGS_WHISPER_MODEL_DIR="$HOME/Library/Application Support/com.terreaux.bearings/models"
python3 tools/speech-benchmark/make_audio.py
python3 tools/speech-benchmark/score.py --self-test
cargo test --release -p bearings --features metal --lib live_vocabulary_benchmark -- --ignored --nocapture > "$results/worker.log"
(cd tools/speech-benchmark && swift apple.swift) > "$results/apple.log"
python3 tools/speech-benchmark/compare.py "$results/worker.log" "$results/apple.log" > "$results/comparison.json"
cat "$results/comparison.json"
```

To run just the native worker, omit the Swift command and its log argument. A partial run cannot replace the [settings reference](../../frontend/src/constants/speechBenchmark.json). Review results before copying a complete report there. Keep the fixture and audio hashes identical when comparing runs. Regenerating audio on another OS or voice version can change the clips.

## Interpretation

The suite uses one synthetic English voice, eight utterances and four seconds of silence. Inputs are mono 16 kHz PCM. The worker calls the same Parakeet and Whisper decoding and spelling functions as live sessions. The separate Apple Speech runner supplies contextual strings with no Bearings spelling pass. Each model runs once with and once without that sample’s terms. Apple Speech and Cohere remain evaluation candidates only.

Word error rate pools word insertions, deletions and substitutions over all spoken reference words, ignoring punctuation and case. Exact terms count case-sensitive whole phrases, including repetitions. Extra mentions and words returned during silence are separate checks. Missing measurements stay null. These file runs bypass device capture, VAD, display and speaker assignment. They cannot establish time to first caption, speaker accuracy or real-world performance.

For another candidate, use `python3 tools/speech-benchmark/score.py --template`, fill each `text` with the candidate output for the matching clip and pass the file to `score.py --results PATH`. An empty string means no words returned. Missing results are rejected. Measure any optional timing fields separately with a monotonic clock in milliseconds. First caption starts at speech onset, caption lag at speech end, final pass at stop and recovery at an induced interruption. The scorer reports sample counts and nearest-rank p50 and p95.
