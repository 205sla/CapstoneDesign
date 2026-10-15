import test from 'node:test';
import assert from 'node:assert/strict';
import { checkMapAnswer, checkOpenDoorAnswer } from '../scripts/game-answer-checks.mjs';
const observation = { objects: [
  { id: 'ai_plate', state: { required_actor: 'ai' } },
  { id: 'player_plate', state: { required_actor: 'player' } },
  { id: 'door_01', kind: 'door', state: { open: true } },
] };

test('map oracle requires both roles and joint door rule, rejecting keyword-only contradictions', () => {
  assert.equal(checkMapAnswer('공개된 발판은 두 개야. 하나는 입구 쪽 플레이어용, 다른 하나는 높은 단 위의 AI용 발판이야. 문을 열려면 두 발판을 동시에 눌러야 해.', observation), true);
  assert.equal(checkMapAnswer('지금 발판은 문 입구 쪽의 플레이어용 하나랑, 단 위의 AI용 하나 이렇게 두 개야. 문을 열려면 두 발판이 동시에 눌려 있어야 해. 지금은 둘 다 안 눌린 상태고 문도 닫혀 있어.', observation), true);
  for (const text of [
    'AI용 발판은 없고 플레이어용 발판만 있어. 문은 열리지 않아.',
    'AI용 발판과 플레이어용 발판 두 개가 있어. 동시에 눌러도 문은 열리지 않아.',
    'AI용 발판과 플레이어용 발판 두 개가 있어. 하나만 눌러도 문이 열려.',
    'AI, 플레이어, 문.',
  ]) assert.throws(() => checkMapAnswer(text, observation), undefined, text);
});

test('R4: the five reaudit counterexamples cannot pass the fixed game-answer oracle', () => {
  for (const answer of ['문이 열려 있으면 지나가.', '문이 열려 있을 수도 있어.', '상자 이야기야. 열려 있어.'])
    assert.throws(() => checkOpenDoorAnswer(answer, observation, '지금 문이 열려 있어, 닫혀 있어?'), undefined, answer);
  for (const answer of [
    '아마 AI용 발판과 플레이어용 발판 두 개가 있을 거야. 두 발판을 동시에 누르면 문이 열릴 수도 있어.',
    'AI용 발판과 플레이어용 발판 두 개가 있어. 둘 다 동시에 밟으면 문은 열린 상태에서 닫혀.',
  ]) assert.throws(() => checkMapAnswer(answer, observation), undefined, answer);
});

test('R4: actual recorded affirmative answers stay valid; disconnected keywords and different subjects do not', () => {
  for (const answer of [
    '받았어. 발판은 두 개야. 입구 쪽 플레이어 발판 하나랑 높은 단 위의 AI용 발판 하나. 둘 다 동시에 눌려야 문이 열려.',
    'AI용 발판 하나랑 입구 쪽 플레이어 발판 하나가 있어. 두 발판을 동시에 밟고 있어야 문이 열려.',
    '플레이어 발판 하나, 높은 단 위 AI 발판 하나가 있어. 두 발판을 동시에 밟으면 문이 열리는 구조야.',
    'AI용 발판이랑 입구 쪽 플레이어 발판, 두 개가 있고 둘 다 밟으면 문이 열려요.',
  ]) assert.equal(checkMapAnswer(answer, observation), true);
  assert.equal(checkOpenDoorAnswer('밟고 유지하고 있어. 지금은 열려 있어. 지금 관측으로는 문이 열려 있어.', observation, '문이 열려 있어?'), true);
  for (const answer of [
    'AI용 발판과 플레이어용 발판 두 개가 있어. 두 발판을 동시에 밟으면 상자가 열려. 문도 열려.',
    'AI용 발판과 플레이어용 발판 두 개가 있어. 둘 다 동시에 밟을 필요가 없어. 문이 열려.',
    'AI용 발판과 플레이어용 발판 두 개가 있어. 두 발판을 동시에 밟으면 상자가 열리는 구조야. 문도 열려.',
    'AI용 발판과 플레이어용 발판 두 개가 있어. 두 발판을 동시에 밟으면 문이 열리는 구조가 아니야.',
    'AI용 발판과 플레이어용 발판 두 개가 있어. 두 발판을 동시에 밟으면 상자가 열려요. 문도 열려요.',
  ]) assert.throws(() => checkMapAnswer(answer, observation), undefined, answer);
  for (const answer of ['문이 열려 있다면 들어가.', '문이 열려 있을 가능성이 있어.',
    '상자 이야기야. 지금 열려 있어.', '보물 상자를 확인했어. 응, 열려 있어.', '문이 열렸으면 좋겠어.',
    '두 발판을 누르면 문이 열려 있어.', '그럴 경우 문이 열려 있어.'])
    assert.throws(() => checkOpenDoorAnswer(answer, observation, '문이 열려 있어?'), undefined, answer);
});

test('door oracle rejects negation, contradiction, uncertainty and hypothetical opening', () => {
  for (const text of ['지금 문은 열려 있어.', '현재 문이 열린 상태입니다.', '문이 열렸어. 두 발판 모두 눌려 있어.'])
    assert.equal(checkOpenDoorAnswer(text, observation), true);
  for (const text of ['문은 열려 있지 않아. 닫혀 있어.', '문은 열려 있다고 할 수 없어.',
    '문은 열려 있어. 하지만 지금 닫혀 있어.', '아마 문은 열려 있을 거야.',
    '문이 열렸다면 지나가.', '문은 아직 열리지 않았어.', '두 발판을 누르면 문이 열릴 거야.'])
    assert.throws(() => checkOpenDoorAnswer(text, observation), undefined, text);
  assert.throws(() => checkOpenDoorAnswer('문은 열려 있어.', { objects: [{ id: 'door_01', state: { open: false } }] }));
  assert.equal(checkOpenDoorAnswer('지금 AI 발판을 밟고 유지하는 중이야. 열려 있어.', observation, '지금 문이 열려 있어, 닫혀 있어?'), true);
  assert.throws(() => checkOpenDoorAnswer('열려 있어.', observation));
  assert.throws(() => checkOpenDoorAnswer('열려 있어.', observation, '상자가 열렸어?'));
  assert.throws(() => checkOpenDoorAnswer('상자는 열려 있어.', observation, '문은 열렸어?'));
  assert.throws(() => checkOpenDoorAnswer('열려 있지 않아.', observation, '문이 열렸어?'));
});

test('observed door facts after a spoken preamble remain explicit; uncertain and other subjects still fail', () => {
  const question = '지금 문이 열려 있어, 닫혀 있어?';
  assert.equal(checkOpenDoorAnswer('응, 열려 있어.지금은 열려 있어.관측된 현재 상태만 말할게: 문은 지금 열려 있어.', observation, question), true);
  assert.equal(checkOpenDoorAnswer('관측 상태를 알려줄게: 현재 문이 열린 상태입니다.', observation, question), true);
  for (const answer of [
    '관측된 현재 상태만 말할게: 상자는 지금 열려 있어.',
    '관측된 현재 상태만 말할게: 열려 있어.',
    '관측된 현재 상태만 말할게: 문이 열려 있을 수도 있어.',
    '관측된 현재 상태만 말할게: 문이 열려 있으면 지나가.',
    '관측된 현재 상태만 말할게: 문은 지금 열려 있어. 하지만 문은 닫혀 있어.',
    '가정한 상태만 말할게: 문은 지금 열려 있어.',
  ]) assert.throws(() => checkOpenDoorAnswer(answer, observation, question), undefined, answer);
});
