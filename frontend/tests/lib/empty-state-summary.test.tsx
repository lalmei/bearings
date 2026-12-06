import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { EmptyStateSummary } from '../../src/components/EmptyStateSummary';

describe('empty summary state', () => {
  test('waits for a transcript before offering summary generation', () => {
    const html = renderToStaticMarkup(<EmptyStateSummary hasModel hasTranscripts={false} onGenerate={() => {}} />);
    expect(html).toContain('when this session has a transcript');
    expect(html).not.toContain('Generate summary');
  });

  test('renders a persistent retryable error', () => {
    const html = renderToStaticMarkup(
      <EmptyStateSummary
        error="Summary request failed"
        hasModel
        hasTranscripts
        onGenerate={() => {}}
      />,
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain('Summary request failed');
    expect(html).toContain('Retry summary');
  });
});
