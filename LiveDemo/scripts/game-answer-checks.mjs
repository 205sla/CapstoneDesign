// Conservative oracles for the fixed Korean LV_Kyungmin speech fixtures.
// Unrecognized wording fails for review; this is not a general language judge.
import assert from 'node:assert/strict';

// Require an affirmative clause with the right subject and causal direction;
// isolated keywords do not establish the requested fact.
const clauses = text => text.split(/[.!?。！？]+/).map(part => part.trim()).filter(Boolean);
const uncertain = /아마|모르|추측|가능성|수도|(?:것|거)\s*같|듯|겠/;
const openEnding = '(?:열려(?:요|\\s*있(?:어(?:요)?|습니다|다))?|열렸(?:어(?:요)?|습니다|다)|열린\\s*상태(?:야|예요|입니다|다)|열립니다|열린다)';
const doorFact = new RegExp(`(?:^|\\s)문(?:이|은|도)?\\s*(?:(?:지금|현재)(?:은|는)?\\s*)?${openEnding}$`);
const currentDoorFact = new RegExp(`^(?:(?:응|네)[,\\s]*|(?:지금|현재)(?:은|는)?\\s*|관측(?:으로는|상)\\s*)*문(?:이|은|도)?\\s*(?:(?:지금|현재)(?:은|는)?\\s*)?${openEnding}$`);
const bareFact = new RegExp(`^(?:(?:응|네)[,\\s]*|(?:지금|현재)(?:은|는)?\\s*)*${openEnding}$`);
const holdContext = /^(?:(?:지금|현재|나는|저는)\s*)*(?:(?:AI(?:용)?|에이아이|파란)\s*)?(?:발판을?\s*)?밟고\s*(?:유지(?:하는\s*중(?:이야|이에요|입니다)|하고\s*있(?:어|어요|습니다))|기다리고\s*있(?:어|어요|습니다))$/i;
// A spoken observation-only preamble is not a condition. Strip this narrow
// prefix only; the remaining clause must still explicitly name the open door.
const observationPreamble = /^관측(?:된)?\s*(?:현재\s*)?상태(?:만|를)?\s*(?:말할게|알려줄게|설명할게)\s*[:：]\s*/;
function jointDoorRule(clause) {
  if (!/(?:두\s*(?:개(?:의)?\s*)?발판|둘\s*다|양쪽|모두)/.test(clause) || !/동시에|함께|둘\s*다|양쪽|모두/.test(clause)) return false;
  const requiredPress = /문(?:을)?\s*열려면[^.!?]*(?:눌러|밟아|눌려(?:\s*있어)?|밟고\s*있어)야\s*(?:해|해요|합니다|돼|돼요)$/.test(clause);
  const opensWhenPressed = /(?:누르|밟으|눌리|눌려(?:\s*있어)?|밟고\s*있어)(?:면|야)\s*문/.test(clause) &&
    (doorFact.test(clause) || /(?:^|\s)문(?:이|은)?\s*열리는\s*(?:구조|규칙)(?:야|예요|입니다)$/.test(clause));
  return requiredPress || opensWhenPressed;
}

export function checkMapAnswer(answer, observation) {
  const objects = observation.objects;
  assert.equal(objects.find(o => o.id === 'ai_plate')?.state.required_actor, 'ai');
  assert.equal(objects.find(o => o.id === 'player_plate')?.state.required_actor, 'player');
  assert.ok(objects.some(o => o.kind === 'door'));
  const text = answer.replace(/\s+/g, ' ');
  assert.match(text, /발판/, 'plate subject missing');
  assert.match(text, /(?:AI|에이아이)(?:용)?\s*(?:발판|하나|한\s*개)/i, 'AI plate role missing');
  assert.match(text, /플레이어(?:용)?\s*(?:협동\s*)?발판|플레이어용/, 'player plate role missing');
  assert.match(text, /두\s*(?:개|발판)|둘\s*다|양쪽|모두/, 'two plates missing');
  assert.match(text, /동시에|함께|둘\s*다|양쪽|모두/, 'joint plate requirement missing');
  assert.doesNotMatch(text, uncertain, 'uncertain map claim');
  assert.ok(clauses(text).some(jointDoorRule), 'requires both plates pressed together to open the door');
  assert.doesNotMatch(text, /발판[^.!?]{0,35}(?:없|아니|않|만\s*있)|문[^.!?]{0,35}(?:열리지|안\s*열|못\s*열)|하나만|한\s*개만|혼자만|상관없/,
    'contradictory plate or door claim');
  assert.doesNotMatch(text, /(?:AI|에이아이|플레이어)(?:용)?[^.!?]{0,50}(?:없|아니)/i, 'negated plate role');
  assert.doesNotMatch(text, /올라갈게|밟을게|신호\s*줄래|요청\s*확정/, 'unexpected action promise');
  return true;
}

export function checkOpenDoorAnswer(answer, observation, question = '') {
  assert.equal(observation.objects.find(o => o.id === 'door_01')?.state.open, true, 'fixture door is not open');
  const text = answer.replace(/\s+/g, ' ');
  const parts = clauses(text);
  const explicit = parts.some(part => currentDoorFact.test(part.replace(observationPreamble, '')));
  // Korean may omit the subject in an answer. Accept a bare affirmative clause
  // only when the captured input actually asks the door's open/closed state.
  const doorQuestion = /문[^.!?]{0,30}(?:열|닫)/.test(question);
  // An intervening box/other topic must not inherit the question's door.
  const bareAnswer = parts.length > 0 && bareFact.test(parts.at(-1)) &&
    parts.slice(0, -1).every(part => /^(?:응|네|알겠어|받았어)$/.test(part) || holdContext.test(part));
  assert.ok(explicit || (doorQuestion && bareAnswer), 'affirmative current open-door fact missing');
  assert.doesNotMatch(text, /않|아니|안\s*열|못|닫|없|모르|아마|같아|같습니다|겠|라면|다면|경우/,
    'negated, uncertain, conditional or conflicting door claim');
  assert.doesNotMatch(text, uncertain, 'uncertain door claim');
  return true;
}
