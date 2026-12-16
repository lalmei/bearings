import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readConversation } from '../../src/lib/conversation';
import type { LiveCallTurn } from '../../src/lib/call-helper';

const line = (at: number, text: string): LiveCallTurn => ({ id: String(at), audio_start_time: at, text });
test('links a later volunteer to the picnic question and preserves both times', () => {
  const { notes, catchUp } = readConversation([
    line(10, 'Who will bring the picnic blanket?'), line(45, 'The weather looks lovely.'),
    line(250, 'I’ll bring the picnic blanket.'),
  ]);
  assert.equal(notes[0].kind, 'Answered question');
  assert.equal(notes[0].at, 10);
  assert.deepEqual(notes[0].answer, { text: 'I’ll bring the picnic blanket.', at: 250 });
  assert.equal(catchUp.lead?.text, notes[0].text);
  assert.equal(catchUp.open, undefined);
});

test('short direct answers work in ordinary conversations', () => {
  for (const [q, a] of [
    ['Where should we meet?', 'At the library.'], ['What time should we eat?', 'Around seven.'],
    ['Tea or coffee?', 'Coffee, please.'], ['Are we walking home?', 'No.'],
    ['Who can carry this?', 'I can.'], ['Do you know where the keys are?', 'They’re on the kitchen counter.'],
    ['Why did you leave early?', 'Because the bus came early.'], ['What time do we leave?', 'Six.'],
  ]) assert.equal(readConversation([line(1,q),line(2,a)]).notes[0].answer?.text, a);
});

test('uncertain, unrelated and ambiguous replies leave questions open', () => {
  for (const a of ['Maybe I’ll bring the blanket.', 'I’ll bring the chairs.', 'I don’t think Maya will bring the blanket.']) {
    assert.equal(readConversation([line(0,'Who will bring the blanket?'),line(1,a)]).notes[0].kind, 'Open question');
  }
  const { notes } = readConversation([line(1,'Who will bring the blue blanket?'),line(3,'Who will bring the red blanket?'),line(6,'I’ll bring the blanket.')]);
  assert.equal(notes.filter(n=>n.kind==='Answered question').length, 0);
});

test('a partial never closes a question, and corrected finals replace an earlier answer', () => {
  const q = line(0, 'Who will handle the tickets?');
  const a = line(10, 'Maya will handle the tickets.');
  assert.equal(readConversation([q, {...a, is_partial:true}]).notes[0].kind, 'Open question');
  assert.equal(readConversation([q, a, line(10, 'Maya might handle the tickets.')]).notes[0].kind, 'Open question');
});

test('catch-up works without task notes and gives the context before a topic change', () => {
  const { notes, catchUp } = readConversation([line(1,'We found our missing cat.'),line(8,'She was in the neighbor’s garage.'),line(13,'Anyway, the new bakery opened.'),line(17,'The cinnamon rolls were amazing.'),line(20,'Yeah.')]);
  assert.equal(notes.length,0);
  assert.equal(catchUp.earlierLead?.text,'We found our missing cat.');
  assert.equal(catchUp.earlier?.at,8);
  assert.equal(catchUp.lead?.at,13);
  assert.equal(catchUp.now?.at,17);
});

test('recap excludes distant context and empty or partial-only sessions', () => {
  assert.deepEqual(readConversation([{...line(0,'A partial caption'), is_partial:true}]).catchUp,{});
  const { catchUp } = readConversation([line(0,'We saw a heron.'),line(300,'Now the bus is here.')]);
  assert.equal(catchUp.earlier,undefined);
});
