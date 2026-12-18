"""Recreate the synthetic mono 16 kHz fixtures with macOS say and afconvert."""
import hashlib
import json
import subprocess
import tempfile
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DEST = ROOT / 'audio'
DEST.mkdir(exist_ok=True)
manifest = []
for fixture in json.loads((ROOT / 'fixtures.json').read_text()):
    target = DEST / (fixture['id'] + '.wav')
    if not fixture['say']:
        with wave.open(str(target), 'wb') as f:
            f.setparams((1, 2, 16000, 0, 'NONE', 'uncompressed'))
            f.writeframes(bytes(32000 * 4))
    else:
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / 'prompt.aiff'
            wav = Path(tmp) / 'prompt.wav'
            subprocess.run(['say', '-v', 'Samantha', '-r', '165', '-o', src, fixture['say']], check=True)
            subprocess.run(['afconvert', '-d', 'LEI16@16000', '-f', 'WAVE', '-c', '1', src, wav], check=True)
            target.write_bytes(wav.read_bytes())
    with wave.open(str(target), 'rb') as f:
        assert (f.getnchannels(), f.getsampwidth(), f.getframerate()) == (1, 2, 16000)
        duration = f.getnframes() * 1000 / 16000
        assert duration > 500
        assert any(f.readframes(f.getnframes())) == bool(fixture['say'])
    manifest.append({'id': fixture['id'], 'duration_ms': duration, 'sha256': hashlib.sha256(target.read_bytes()).hexdigest()})
(ROOT / 'audio.json').write_text(json.dumps(manifest, indent=2))
print(f'Validated {len(manifest)} mono PCM fixtures')
