import { expect, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { SpeechComparison } from '../../src/components/SpeechComparison';
import data from '../../src/constants/speechBenchmark.json';

test('offline comparisons follow the browsed engine and never offer candidates for selection', async () => {
  let view!: ReactTestRenderer;
  await act(async () => { view = create(<SpeechComparison provider="parakeet" />); });
  try {
    const text = () => JSON.stringify(view.toJSON());
    const select = (name: string) => {
      const button = view.root.findAllByType('button').find(item => item.children[0] === name)!;
      act(() => button.props.onClick());
      expect(button.props['aria-pressed']).toBe(true);
    };
    expect(text()).toContain(data.runs.parakeet.model);
    expect(text()).toContain(`${data.runs.apple.vocabulary.word_error_pct}%`);
    select('Without vocabulary');
    expect(text()).toContain(`${data.runs.parakeet.baseline.word_error_pct}%`);
    act(() => view.update(<SpeechComparison provider="localWhisper" />));
    expect(text()).toContain(data.runs.whisper.model);
    select('With vocabulary');
    expect(text()).toContain(`${data.runs.whisper.vocabulary.word_error_pct}%`);
    select('Cohere Transcribe');
    expect(text()).toContain('Pending');
    expect(text()).not.toContain(`${data.runs.apple.vocabulary.word_error_pct}%`);
    expect(view.root.findAllByType('input')).toHaveLength(0);
    expect(view.root.findAllByType('select')).toHaveLength(0);
  } finally {
    act(() => view.unmount());
  }
});
