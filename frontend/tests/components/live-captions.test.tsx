import { useAutoScroll } from '../../src/hooks/useAutoScroll';
import { afterAll, expect, mock, test } from 'bun:test';
import { createRef, Fragment } from 'react';
import { act, create } from 'react-test-renderer';

const tooltip = { ...await import('../../src/components/ui/tooltip') };
mock.module('../../src/components/ui/tooltip', () => ({
  Tooltip: Fragment, TooltipTrigger: ({ children }: React.PropsWithChildren) => children, TooltipContent: Fragment,
}));
afterAll(() => { mock.module('../../src/components/ui/tooltip', () => tooltip); });
const { VirtualizedTranscriptView } = await import('../../src/components/VirtualizedTranscriptView');

test('a full live caption stays readable through a late speaker label and a correction', () => {
  const scroll = createRef<HTMLDivElement>();
  const line = 'The new meeting time is Thursday at four in the afternoon.';
  const render = (text: string, speakerLabel?: string) => (
    <VirtualizedTranscriptView isRecording workspaceScrollRef={scroll}
      segments={[{ id: 'turn', timestamp: 0, text, speakerLabel }]} />
  );
  let view!: ReturnType<typeof create>;
  act(() => { view = create(render(line)); });
  try {
    const caption = () => view.root.findByType('article').findByType('p').children.join('');
    expect(caption()).toBe(line);
    act(() => view.update(render(line, 'Speaker 1')));
    expect(caption()).toBe(line);
    const corrected = line.replace('Thursday', 'Friday');
    act(() => view.update(render(corrected, 'Speaker 1')));
    expect(caption()).toBe(corrected);
  } finally {
    act(() => view.unmount());
  }
});

test('a tall incoming caption follows live unless the reader has scrolled up or paused', () => {
  let onScroll!: () => void;
  const container = {
    scrollTop: 0, clientHeight: 200, scrollHeight: 200,
    addEventListener: (_event: string, handler: () => void) => { onScroll = handler; },
    removeEventListener: () => {},
  };
  const scroll = { current: container as unknown as HTMLDivElement };
  function Reader({ count, paused = false }: { count: number; paused?: boolean }) {
    useAutoScroll({ scrollRef: scroll, segments: Array(count), isRecording: true, isPaused: false, disableAutoScroll: paused });
    return null;
  }
  let view!: ReturnType<typeof create>;
  act(() => { view = create(<Reader count={1} />); });
  try {
    container.scrollHeight = 450;
    act(() => view.update(<Reader count={2} />));
    expect(container.scrollTop).toBe(450);
    container.scrollTop = 30;
    act(onScroll);
    act(() => view.update(<Reader count={3} />));
    expect(container.scrollTop).toBe(30);
    container.scrollTop = 250;
    act(onScroll);
    container.scrollHeight = 600;
    act(() => view.update(<Reader count={4} paused />));
    expect(container.scrollTop).toBe(250);
  } finally {
    act(() => view.unmount());
  }
});

test('timestamps and stars use the chosen line while playback follows the audio', () => {
  const scroll = createRef<HTMLDivElement>();
  const onSeek = mock((_time: number) => {});
  const onStar = mock((_id: string) => {});
  let view!: ReturnType<typeof create>;
  act(() => { view = create(<VirtualizedTranscriptView isRecording workspaceScrollRef={scroll}
    playbackTime={5.25} onSeek={onSeek} onStar={onStar}
    segments={[{ id: 'a', timestamp: 0, text: 'One' }, { id: 'b', timestamp: 5, text: 'Two', starred: true }]} />); });
  try {
    const [a, b] = view.root.findAllByType('article');
    expect(a.props['aria-current']).toBeUndefined();
    expect(b.props['aria-current']).toBe('time');
    b.findByProps({ 'aria-label': 'Play from 00:05' }).props.onClick();
    const star = b.findByProps({ 'aria-label': 'Unstar line at 00:05' });
    expect(star.props['aria-pressed']).toBe(true);
    star.props.onClick();
    expect(onSeek).toHaveBeenCalledWith(5);
    expect(onStar).toHaveBeenCalledWith('b');
  } finally {
    act(() => view.unmount());
  }
});
