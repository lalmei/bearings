import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAdviceTrigger, retrieveNote } from '../../src/lib/call-helper.ts';

test('detects questions and discussion cues, not routine talk', () => {
  for (const sentence of ['When is our next review', 'Can you check that for us?', 'We need to confirm the fee before we agree.']) {
    assert.equal(isAdviceTrigger(sentence), true);
  }
  for (const sentence of ['Hi there?', 'I finished the slides last night.', 'Good to see you both.']) {
    assert.equal(isAdviceTrigger(sentence), false);
  }
});

test('retrieves a bounded excerpt from supplied notes only', () => {
  const notes = 'The scope has three technical workstreams.\n\nThe trial budget is $4,000 and includes installation.';
  assert.match(retrieveNote(notes, 'What is in the trial budget?'), /\$4,000/);
  assert.equal(retrieveNote(notes, 'When does the conference start?', 'trial budget'), undefined);
});

const { decodeCallResult, indexCallSources, lookupCallContext, shouldReviewCallTurn } =
  await import('../../src/lib/call-helper.ts');

test('finds product and policy sources from statements without question marks', () => {
  const index = indexCallSources([
    { name: 'catalog.csv', text: 'SKU,Name,Feature\nAR-51,Arctic,Insulated\nAR-52,Sierra,Lightweight' },
    { name: 'rollout.md', text: '# Renewal policy\nPilot renewals need a signed data agreement.\n\n# Budget\nA separate quote covers onboarding.' },
  ]);
  const product = lookupCallContext(index, 'We were talking about AR-51.', '');
  assert.equal(product.sources[0].line, 2);
  assert.match(product.sources[0].excerpt, /SKU,Name,Feature/);
  assert.ok(shouldReviewCallTurn('AR-51', product.sources.length > 0));
  const shift = 'The signed data agreement will affect pilot renewals.';
  assert.ok(shouldReviewCallTurn(shift, false));
  assert.equal(lookupCallContext(index, shift, '').sources[0].name, 'rollout.md');
  assert.equal(shouldReviewCallTurn('Thanks, yes, okay.', false), false);
});

test('keeps only supplied citations and drops uncited factual briefings', () => {
  const [source] = lookupCallContext(indexCallSources([
    { name: 'agenda.md', text: 'The Riverwalk project starts next Monday.' },
  ]), 'The Riverwalk project came up.', '').sources;
  assert.equal(decodeCallResult('{"kind":"quiet"}', [source]), undefined);
  assert.equal(decodeCallResult('{"kind":"brief","topic":"Riverwalk","advice":"Starts tomorrow","sources":[99]}', [source]), undefined);
  const good = decodeCallResult('{"kind":"brief","topic":"Riverwalk","advice":"Starts Monday","sources":[1,99]}', [source]);
  assert.deepEqual(good.sources, [source]);
  assert.equal(decodeCallResult('{"kind":"ask","topic":"Riverwalk","advice":"Who owns the start date?","sources":[]}', []).kind, 'ask');
});

test('resolves an indirect document question from prior project context and pin', () => {
  const index = indexCallSources([
    { name: 'analysis-report.tex', text: '\\section{Overlap checks}\nAppendix D.2 describes the real-virtual overlap checks.' },
    { name: 'other.md', text: 'The appendix includes unrelated overlap checks.' },
  ]);
  const direct = lookupCallContext(index, 'Check appendix D2', '');
  assert.equal(direct.sources[0].name, 'analysis-report.tex');
  const indirect = lookupCallContext(index, 'Where does the report cover that?', 'We were discussing the real virtual overlap checks.', 'analysis-report.tex');
  assert.equal(indirect.sources[0].name, 'analysis-report.tex');
  assert.match(indirect.sources[0].excerpt, /Appendix D.2/);
  assert.equal(lookupCallContext(index, 'Where does the report cover that?', '', 'analysis-report.tex').sources.length, 0);
});

test('live call turn scopes an indirect question to the linked brief and highlights only the question', async () => {
  const { prepareCallTurn } = await import('../../src/lib/call-helper.ts');
  const index = indexCallSources([{ name: 'Pilot brief', text: '## Pilot timing\nThe two-week pilot begins when the sample export is received.' }]);
  const earlier = [{ id: '1', text: 'I’ve got the pilot brief open.' }];
  const text = 'The pilot runs for two weeks. Is that from kickoff, or from when we receive the sample export?';
  const turn = prepareCallTurn(index, { id: '2', text }, earlier);
  assert.equal(text.slice(turn.highlight.start, turn.highlight.end), 'Is that from kickoff, or from when we receive the sample export?');
  assert.match(turn.sources[0].excerpt, /sample export is received/);
  assert.equal(prepareCallTurn(index, { id: '3', text: 'Great to see everyone today!' }, earlier), undefined);
  assert.equal(prepareCallTurn(index, { id: '2', text, is_partial: true }, earlier), undefined);
});

test('a cited reply with a follow-up stays visibly incomplete', () => {
  const sources = [{ id: 1, name: 'Pilot brief', line: 1, excerpt: 'Operations sends it. Individual owner open.' }];
  const result = decodeCallResult(JSON.stringify({
    kind: 'brief', topic: 'Owner', advice: 'Operations sends the export. The person is still open.',
    followup: 'Who in Operations will send it?', sources: [1],
  }), sources);
  assert.equal(result.kind, 'ask');
  assert.equal(result.followup, 'Who in Operations will send it?');
  assert.deepEqual(result.sources, sources);
});

test('repeated partials and duplicate finals leave one corrected live turn', async () => {
  const { mergeCallTurns } = await import('../../src/lib/call-helper.ts');
  const text = 'Does it start on written approval?';
  const turns = mergeCallTurns([
    { id: 'partial', audio_start_time: 4, text: 'Does it start', is_partial: true },
    { id: 'final', audio_start_time: 4, text: 'Does it start at kickoff?' },
    { id: 'correction', audio_start_time: 4, text },
    { id: 'duplicate', audio_start_time: 4, text },
    { id: 'late-partial', audio_start_time: 4, text: 'Does it start on', is_partial: true },
  ]);
  assert.deepEqual(turns.map(turn => turn.id), ['correction']);
});

test('an unprepared call can cite an ordinary caption in the same turn', async () => {
  const { prepareCallTurn, suggestWithoutModel } = await import('../../src/lib/call-helper.ts');
  const heard = 'The venue doors open at nine. When do the venue doors open?';
  const request = prepareCallTurn(indexCallSources([]), { id: '1', text: heard, audio_start_time: 65 }, []);
  const reply = suggestWithoutModel(request.heard, request.sources);
  assert.equal(reply.sources[0].heading, '01:05');
  assert.equal(reply.sources[0].excerpt, 'The venue doors open at nine.');
  assert.equal(reply.kind, 'brief');
  assert.equal(heard.slice(request.highlight.start, request.highlight.end), request.heard);
});

test('without materials or a model, a blocker gets a follow-up and chatter stays quiet', async () => {
  const { prepareCallTurn, suggestWithoutModel } = await import('../../src/lib/call-helper.ts');
  const index = indexCallSources([]);
  const prepare = text => prepareCallTurn(index, { id: '2', text }, [
    { id: '1', text: 'We are blocked by the weather.', is_partial: true },
  ]);
  const request = prepare('We are blocked by the weather.');
  assert.deepEqual(request.sources, []);
  const reply = suggestWithoutModel(request.heard, []);
  assert.equal(reply.kind, 'ask');
  assert.match(reply.advice, /\?$/);
  assert.ok(prepare('Who owns this?'));
  assert.equal(prepare('How are you?'), undefined);
  assert.equal(prepare('Thanks for coming.'), undefined);
});
