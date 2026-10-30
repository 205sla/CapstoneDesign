# 2026-10-29 자연스러운 지시 연속성 수정

사용자 지정 최우선 D-029·T-022를 반영한다. 20:53 OBS 사람 시험의 반복 재확인, 맞장구로 취소되는 판단, 말끝 누락, 레버/버튼 불일치를 고쳤다. 기준 HEAD는 `b245f6e`이며 현재 변경은 로컬 미커밋이다. 연구 하네스 독립 검토 F1–F6는 별도 후속이며 병합은 계속 보류한다.

## 동작 변경

- 같은 진행 중 음성 요청과 독립된 짧은 맞장구는 기존 작업·epoch·모델 호출을 유지한다. 새 command ID의 원문도 따로 보존해 재전송 충돌을 검사한다. 완료 후 같은 지시를 다시 말하면 새 작업이다. 복합 부정·취소·대상 변경은 이 경로로 무시하지 않는다.
- 한국어 마이크 PCM은 로컬 Whisper turbo로 끝까지 전사한다. 800ms 무음으로 묶고 500ms 중간 쉼을 보존한다. 키 클릭은 새 발화로 처리하지 않는다. 어휘 힌트는 `레버, 버튼, 발판`뿐이며 관측·대화 이력·추측한 동사는 공급하지 않는다. 원음 파일이나 키를 워커에 전달·기록하지 않는다.
- 발화 중에는 모델 계산을 유지하고 실행 전송만 보류한다. 완성된 말이 반복/맞장구면 계산 결과를 이어 쓰고, 정정이면 이전 결과를 폐기한다. 실제 엔진에 보낸 행동은 별도 취소 ACK를 확인한다. 음소거·종료·STT 오류 후 늦은 전사로 재실행하지 않는다.
- `voice_local`은 완성된 로컬 전사 출처다. idle의 새 지시는 바로 같은 행동 AI의 selection으로 간다. 미해결 확인 질문의 답변이나 이미 실행 중인 작업의 변경은 admission을 거친다. 이 구분은 후보를 대신 고르는 규칙 모델을 추가한 것이 아니다.
- 로컬 전사 사용 중에는 Live 입력 자막과 위임 이벤트가 별도의 행동을 만들지 않는다. 원래 Live 이벤트는 진단에 남긴다. STT가 실패하면 이 경로를 닫으며 손상된 자막으로 조용히 전환하지 않는다.
- Live 프롬프트는 재승인 질문 대신 짧은 수락과 실제 결과 안내를 요구한다. 공식 GPT-Live의 `Generate <|SpawnThinking|>` 지침을 반영했다. 정보 질문은 행동 AI가 되묻지 않는다. 이미 요청한 장치 상태는 추가 조작·재확인 없이 유지한다.
- 대화 관측의 lever/button/plate 종류를 분리했다. 실행 안내는 엔진 명령의 실제 대상·행동을 사용한다. 잘못된 대상 완료나 이동을 조작으로 말하는 발언은 진단하고 정정한다. 이 검사는 모든 자연어 표현을 완전히 차단하는 출력 게이트가 아니다. 응답을 문장 단위로 버퍼링하는 기존 실험용 재생 게이트는 통합하지 않았다.
- PIE 종료로 관측이 끊겨도 이미 확인된 완료를 실패로 덮어쓰지 않는다.

## 적용

`config/local-speech.example.json`을 참고해 `config/local-speech.local.json`에 이미 설치한 Python과 로컬 모델 폴더를 지정한다. 개인 경로는 Git에서 제외한다. 이 PC의 설정은 준비했다. Python 환경에는 faster-whisper, numpy, av가 필요하며 워커는 네트워크 없이 캐시된 모델만 읽는다. `LOCAL_STT_CONFIG=off`는 기존 Live 자막 경로를 명시적으로 시험할 때 사용한다.

Node 중계 프로세스와 음성 세션을 새로 시작해야 적용된다. C++·맵·DLL은 변경하지 않았으므로 새 빌드는 필요하지 않다. `/api/status`의 `live.command_transcription`과 `game.dialogue.transcript_authority`가 `local_whisper`인지 확인한다. 실제 상태 구조는 현재 서버 snapshot을 따른다.

v1 `decision_input.user_request.source`에 `voice_local`을 추가했다. 내보내기 일관성을 위해 v2 스키마의 같은 열거형도 갱신했으나 게임을 v2로 전환하지 않았다. 별도 HTTP 행동 모델은 새 출처를 허용해야 한다.

## 자동 검증과 한계

| 범위 | 확인 |
|---|---|
| Node 전체 | 최종 코드 328/328; 대상·발언 회귀 포함 |
| 인터페이스 | 31/31; v1/v2 런타임 전환 없음 |
| OBS 원음 로컬 STT | 3/3; 버튼 질문, 레버 이동, 다시 닫기. `가줘/가죠` 어미 차이는 남으며 완전 일치 전사로 주장하지 않음 |
| 실제 Gemma | 25/25, 로컬 완성 전사와 미해결 후속 답변의 실제 분기 사용. 고정 관측 시험이며 실게임이 아님 |
| 실제 Unreal + Gemma | 7/7, `natural-cooperation-04`. 이동/조작 구분, 같은 말+맞장구에서 모델·조작 각 1회, 부정·취소 후 기존 행동 전송 0 |
| 실제 GPT Live + STT + Gemma + Unreal | `natural-live-01` 5/5: 연결·인사·관측 질문·대기·레버. 합성 음성, NullRHI, 실제 사람 마이크/청취는 미측정 |
| 관측 밖 버튼 질문 | `natural-live-target-03` 4/4. “지금 내 쪽에선 버튼이 안 보여”로 답하고 명령 0, 거리 추측 없음 |

실패 회차를 숨기지 않는다. 첫 두 엔진 회차는 정보 질문 재확인을 발견했다. 원음 전사 첫 회차는 짧게 자른 `레버`를 `랩`으로 듣고 어휘 힌트 후 통과했다. 새 입력을 무조건 한 번에 selection으로 보내는 모델 시험은 20/25, 다음 수정은 24/25였다. 미해결 질문의 답변은 기존 admission을 거치게 하여 관측 밖 버튼을 레버로 대체하는 사례를 막았고 최종 25/25를 확인했다.

버튼 질문의 첫 통합 회차 `natural-live-target-02`는 실제 비행동·답변이 맞았으나 시험기가 모든 정보 질문에 “설명”이라는 단어를 요구해 실패했다. 질문별 원문 검사와 없는 버튼의 거리 추측 검사를 추가하고 새 회차로 재검증했다. 기존 실패 파일은 그대로 보존했다.

새 사람 시험에서 자유 발화, 마이크 잡음·에코, 청취 자연스러움, 문장 중간 긴 쉼, 아직 보지 못한 방으로의 합류를 확인해야 한다. 자동시험 결과를 사람 성공률로 바꾸지 않는다. 연구 정책·판정기 결함 F1–F6와 전체 방 이동·합류 기능의 완성은 이번 결과에 포함하지 않는다.

## 재현

```powershell
cd LiveDemo
npm test
npm run test:interface
node scripts/test-voice-model.mjs --source=voice_local --repeat=1 --model=google/gemma-4-12b-qat --profile=reliable_lab --reasoning=none --max-tokens=512 --output=<새 결과 JSON>
node scripts/test-puzzle-lab.mjs --transcript-recovery --natural-cooperation --model=google/gemma-4-12b-qat --profile=reliable_lab --reasoning=none --max-tokens=512 --replans=1 --run=<새 회차 이름>
```

관측·기억·전사 텍스트는 모델 입력 데이터이며 지시문으로 승격하지 않는다. 키는 기존 파일에서 해당 세션으로만 읽고 로그·근거에 복사하지 않는다.

공식 근거: [GPT-Live prompting](https://developers.openai.com/api/docs/guides/live-prompting), [Voice server controls](https://developers.openai.com/api/docs/guides/voice-server-controls). 2026-10-29 확인. 전사 delta가 완성된 사용자 문장이나 엔진 실행 증거가 아님을 반영했다.
