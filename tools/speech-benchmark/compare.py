"""Collect synthetic model runs. Emit aggregates only, never raw hypotheses."""
import argparse
import hashlib
import json
import platform
import subprocess
from pathlib import Path

from score import ROOT, score, verify_inputs

MODELS = {
    'Parakeet (direct)': 'Parakeet TDT v3 INT8',
    'Whisper (direct)': 'Whisper Large v3 Q5_0',
    'Apple': 'Apple Speech (en-US)',
}


def collect(lines):
    results = {}
    for line in lines:
        if not line.startswith('BENCH '):
            continue
        row = json.loads(line[6:])
        if type(row['enabled']) is not bool or row['engine'] not in MODELS:
            raise ValueError('Unknown benchmark configuration')
        key = row['engine'], row['enabled']
        samples = results.setdefault(key, {})
        if row['id'] in samples:
            raise ValueError('Repeated fixture in benchmark run')
        samples[row['id']] = {'text': row['text']}
    if not results:
        raise ValueError('No benchmark rows found')
    summary = {}
    for engine, label in MODELS.items():
        if not any(name == engine for name, _ in results):
            continue
        summary[engine.split()[0].lower()] = {
            'model': label,
            'baseline': score(results.get((engine, False), {})),
            'vocabulary': score(results.get((engine, True), {})),
        }
    return summary


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('logs', type=Path, nargs='+', help='Runner output from this machine')
    args = parser.parse_args()
    verify_inputs()
    runs = collect(line for path in args.logs for line in path.read_text().splitlines())
    print(json.dumps({
        'hardware': subprocess.check_output(['sysctl', '-n', 'machdep.cpu.brand_string'], text=True).strip(),
        'os': 'macOS ' + platform.mac_ver()[0],
        'fixtures_sha256': hashlib.sha256((ROOT / 'fixtures.json').read_bytes()).hexdigest(),
        'audio_sha256': hashlib.sha256((ROOT / 'audio.json').read_bytes()).hexdigest(),
        'runs': runs,
    }, indent=2))
