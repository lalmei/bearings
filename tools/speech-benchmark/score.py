"""Score one set of offline hypotheses. Outputs only aggregate metrics."""
import argparse
import hashlib
import json
import math
import re
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SAMPLES = json.loads((ROOT / 'fixtures.json').read_text())
MANIFEST = json.loads((ROOT / 'audio.json').read_text())
TIMINGS = ('first_caption_ms', 'caption_lag_ms', 'final_pass_ms', 'recovery_ms')


def tokens(text):
    return re.findall(r"\w+(?:['’]\w+)*", unicodedata.normalize('NFC', text).replace('’', "'"))


def distance(a, b):
    line = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        prev, line = line, [i]
        for j, y in enumerate(b, 1):
            line.append(min(prev[j] + 1, line[j-1] + 1, prev[j-1] + int(x != y)))
    return line[-1]


def count(words, name):
    length = len(name)
    return sum(words[i:i+length] == name for i in range(len(words)-length+1))


def percent(a, b):
    return round(a * 100 / b, 2) if b else None


def summarize(values):
    if not values:
        return None
    ordered = sorted(values)
    return dict(n=len(values), p50=ordered[math.ceil(.5 * len(values)) - 1],
                p95=ordered[math.ceil(.95 * len(values)) - 1])


def score(rows):
    if not isinstance(rows, dict) or set(rows) != {s['id'] for s in SAMPLES}:
        raise ValueError('Expected one entry per fixture ID, including silence.')
    edits = total_words = expected = correct = extra = silence_words = 0
    metrics = {k: [] for k in TIMINGS}
    for sample in SAMPLES:
        row = rows[sample['id']]
        if not isinstance(row, dict) or not isinstance(row.get('text'), str):
            raise ValueError('Each fixture needs a string text field. Use an empty string for no output.')
        if set(row) - {'text', *TIMINGS}:
            raise ValueError('Unexpected metric field.')
        for key in TIMINGS:
            if key in row:
                t = row[key]
                if type(t) not in (int, float) or t < 0 or not math.isfinite(t):
                    raise ValueError('Time must be nonnegative and finite.')
                metrics[key].append(t)
        ref, hyp = tokens(sample['reference']), tokens(row['text'])
        if ref:
            edits += distance([t.casefold() for t in ref], [t.casefold() for t in hyp])
            total_words += len(ref)
        else:
            silence_words += len(hyp)
        for term in sample['terms']:
            name = tokens(term)
            target, actual = count(ref, name), count(hyp, name)
            expected += target
            correct += min(actual, target)
            extra += max(0, actual - target)
    return dict(utterances=len(rows), word_error_pct=percent(edits, total_words),
                reference_words=total_words, word_edits=edits, term_hits=correct,
                term_references=expected, exact_term_recall_pct=percent(correct, expected),
                exact_term_precision_pct=percent(correct, correct + extra),
                excess_term_mentions=extra, words_during_silence=silence_words,
                **{k: summarize(v) for k, v in metrics.items()})


def self_test():
    refs = {s['id']: {'text': s['reference']} for s in SAMPLES}
    perfect = score(refs)
    assert perfect['word_error_pct'] == 0 and perfect['exact_term_recall_pct'] == 100
    refs['names']['text'] = refs['names']['text'].replace('Terreaux', 'terreaux')
    assert score(refs)['term_hits'] == perfect['term_hits'] - 1
    assert score(refs)['word_error_pct'] == 0
    refs['silent']['text'] = 'SureWerx'
    refs['negative']['text'] += ' SureWerx'
    assert score(refs)['excess_term_mentions'] == 2 and score(refs)['words_during_silence'] == 1
    assert score(refs)['word_edits'] == 1
    refs['phrase']['text'] = 'Northline Supply'
    refs['phrase']['first_caption_ms'] = 700
    assert score(refs)['first_caption_ms']['p50'] == 700
    assert distance(['a', 'b'], ['b', 'c']) == 2
    assert count(['a', 'b', 'b'], ['b']) == 2
    del refs['ordinary']
    try:
        score(refs)
    except ValueError:
        pass
    else:
        raise AssertionError('Incomplete run was accepted')
    print('Synthetic scoring checks passed. No model ran.')


def verify_inputs():
    if {s['id'] for s in SAMPLES} != {s['id'] for s in MANIFEST}:
        raise ValueError('Manifest and fixtures differ')
    for sample in MANIFEST:
        path = ROOT / 'audio' / (sample['id'] + '.wav')
        if hashlib.sha256(path.read_bytes()).hexdigest() != sample['sha256']:
            raise ValueError('Audio hash mismatch')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument('--self-test', action='store_true')
    group.add_argument('--results', type=Path)
    group.add_argument('--template', action='store_true')
    args = parser.parse_args()
    verify_inputs()
    if args.self_test:
        self_test()
    elif args.template:
        print(json.dumps({s['id']: {'text': None} for s in SAMPLES}, indent=2))
    else:
        print(json.dumps(score(json.loads(args.results.read_text())), indent=2))
