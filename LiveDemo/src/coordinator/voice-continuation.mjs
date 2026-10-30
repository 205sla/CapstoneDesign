// Suppress only repetitions and standalone listening cues. This never selects
// an action, completes a clipped verb, or ignores a compound correction.
const normalize = text => text.normalize('NFC').toLowerCase().replace(/[\s,.!?。！？，]+/gu, '');
const ack = value => /^(?:(?:응|어|네|예|그래|맞아|맞|알겠어|좋아|오케이|yes|ok))+$/.test(normalize(value));
export function isVoiceContinuation(text, previous, turns, previousTurns) {
  const anchor = previousTurns?.map(t=>t.text).filter(value=>!ack(value)).at(-1) ?? previous;
  const same = value => normalize(value) === normalize(anchor);
  return (same(text) || ack(text)) && (!turns || turns.every(t => same(t.text) || ack(t.text)));
}
