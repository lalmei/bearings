import { useState } from 'react';
import { FlaskConical } from 'lucide-react';
import benchmark from '@/constants/speechBenchmark.json';

type Candidate = 'Apple Speech' | 'Cohere Transcribe';
type Mode = 'vocabulary' | 'baseline';
const candidates: Candidate[] = ['Apple Speech', 'Cohere Transcribe'];
const modes: Mode[] = ['vocabulary', 'baseline'];

function Choices<T extends string>({ label, items, value, onChange, name }: {
  label: string;
  items: T[];
  value: T;
  onChange: (item: T) => void;
  name: (item: T) => string;
}) {
  return (
    <div role="group" aria-label={label} className="flex w-fit flex-wrap gap-1 rounded-lg bg-muted p-1">
      {items.map(item => (
        <button key={item} type="button" onClick={() => onChange(item)} aria-pressed={item === value}
          className="rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm focus-visible:ring-2 focus-visible:ring-ring">
          {name(item)}
        </button>
      ))}
    </div>
  );
}

// Inspecting a candidate must never change the saved model or trigger a download.
export function SpeechComparison({ provider }: { provider: 'parakeet' | 'localWhisper' }) {
  const [candidate, setCandidate] = useState<Candidate>('Apple Speech');
  const [mode, setMode] = useState<Mode>('vocabulary');
  const active = benchmark.runs[provider === 'parakeet' ? 'parakeet' : 'whisper'];
  const reference = active[mode];
  const other = candidate === 'Apple Speech' ? benchmark.runs.apple[mode] : null;
  const metrics = [
    ['Word error rate', `${reference.word_error_pct}%`, other && `${other.word_error_pct}%`],
    ['Exact term matches', `${reference.term_hits} / ${reference.term_references}`, other && `${other.term_hits} / ${other.term_references}`],
    ['Extra term mentions', reference.excess_term_mentions, other?.excess_term_mentions],
    ['Words in silence', reference.words_during_silence, other?.words_during_silence],
    ['First caption', 'Unmeasured', null],
    ['Speaker accuracy', 'Unmeasured', null],
  ] as const;

  return (
    <section aria-label="Speech benchmarks" className="flex flex-wrap gap-5 rounded-xl border border-border bg-card p-5 text-sm">
      <div className="min-w-0 flex-[1_1_14rem] space-y-3">
        <h3 className="flex items-center gap-2 font-semibold">
          <FlaskConical className="h-4 w-4" aria-hidden /> Under evaluation
        </h3>
        <Choices label="Candidate engine" items={candidates} value={candidate} onChange={setCandidate} name={item => item} />
        <p className="text-muted-foreground">
          {other
            ? 'Apple Speech was tested offline in US English. Live caption timing and other languages still need testing.'
            : 'Cohere Transcribe still needs local testing for memory use, speed and recognition of names.'}
        </p>
        <p>These engines are unavailable for live captions.</p>
      </div>
      <div className="min-w-0 flex-[2_1_23rem] space-y-3">
        <Choices label="Test conditions" items={modes} value={mode} onChange={setMode}
          name={item => item === 'vocabulary' ? 'With vocabulary' : 'Without vocabulary'} />
        <table className="w-full table-fixed text-right tabular-nums" aria-live="polite">
          <caption className="sr-only">Offline speech results {mode === 'baseline' ? 'without' : 'with'} vocabulary</caption>
          <thead>
            <tr>
              <th scope="col" className="w-2/5 text-left font-medium">Measure</th>
              <th scope="col" className="pb-2 font-medium">{provider === 'parakeet' ? 'Parakeet' : 'Whisper'}</th>
              <th scope="col" className="pb-2 font-medium">{candidate}</th>
            </tr>
          </thead>
          <tbody>
            {metrics.map(([metric, current, comparison]) => (
              <tr key={metric} className="border-t border-border">
                <th scope="row" className="py-2 text-left font-normal text-muted-foreground">{metric}</th>
                <td className="break-words">{current}</td>
                <td className="break-words">{comparison ?? (other ? 'Unmeasured' : 'Pending')}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {active.model} · {benchmark.hardware} · {benchmark.os}. Reference run on {reference.utterances} synthetic clips
          with one English voice and silence. Results may differ in your calls.
          {mode === 'vocabulary' && other && ' Bearings also corrects spelling. Apple Speech received the same terms as context only.'}
        </p>
      </div>
    </section>
  );
}
