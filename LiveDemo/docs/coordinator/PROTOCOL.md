# v2 통신·자체 검사

[행동 계약](ACTION_CONTRACT.md)을 먼저 읽는다. JSON Schema는 언어 공통 wire 인터페이스다. Node 참조 구현은 v1 공통 필드를 복제해 사용하며 기존 v1 정의를 변경하지 않는다. v1 변경 후에는 v2 생성 일치 테스트도 실행한다.

| 담당자가 구현할 호출 경계 | 내용 |
|---|---|
| getObservation(context, {signal}) | v2 observation 반환 |
| decide(decisionInput, {signal}) | 정확한 후보 또는 ask인 decision_response 반환 |
| execute(command, {signal}) | 전송. 실제 결과는 별도 이벤트 |
| cancel(cancelIdentity, {signal}) | 실제 정지·hold 해제 후 cancelled |
| subscribe(onExecutionEvent) | 실제 이벤트 구독, 구독 해제 함수 반환 |

위 서비스/바인딩은 아직 연결되지 않았다. 조정기가 request/task/epoch/operation을 발급하고 모델 어댑터는 정확한 요청 identity를 반환한다. Unreal은 받은 operation identity를 이벤트에 유지한다. AI 관찰 세션은 Node session과 별개다.

v2 hello는 schema_version=2, session_id, map_instance_id, supported_actions=[move_to,interact]다. **기존 print bridge hello의 대체 패킷이 아니다.** 담당자가 기존 소켓의 연결 협상/envelope 매핑을 추가해야 한다. 버전이 다른 상대와 자동 호환하지 않는다.

| 연결할 전송 경계 | 본문 스키마 이름 |
|---|---|
| game.observation | observation |
| 모델 HTTP 요청/응답 | decision_input / decision_response |
| game.action.execute | execution_command |
| game.action.cancel | cancel |
| game.execution.event | execution_event |

실제 주소·모델 ID는 설정에서 주입한다. 검사기는 네트워크나 엔진을 호출하지 않는다.

조정기는 `validateDecision(decision,input)` → ask면 질문 후 종료 → `revalidateDecision(decision,input,freshObservation)` → fresh revision/guard로 command 작성 → `validateCommand(command,freshObservation,Date.now())` 후 전송한다. 최종 물리 검사는 게임 스레드가 수행한다. 함수들은 `src/action-interface/v2.mjs`에서 export된다.

LiveDemo 폴더에서:

```powershell
npm run test:interface
npm run interface:export
npm run interface:check -- validate observation C:\work\my-observation.json
npm run interface:check -- audit C:\work\my-trace.json
npm run interface:check -- audit docs/coordinator/action-interface-v2/hold.trace.json
```

validate는 단일 메시지, audit는 메시지 간 연결까지 검사한다. JSON 결과, 성공 exit=0 / 실패 exit=1. entry는 0부터 시작하는 항목 번호, path는 오류 필드다. 첫 오류에서 멈추므로 수정 후 재검사한다.

trace는 `{ "now_unix_ms":1000, "entries":[{"type":"hello","value":...}, ...] }` 형식이다. 완전한 move/interact/hold 예제가 생성 폴더에 있다. 합성 예제 시각을 실제 로그에 복사하지 말고 실제 dispatch 당시 시각/기한을 기록한다. JSON BOM은 허용한다.

순서: hello → decision_input → decision_response → 최신 observation → execution_command → accepted → running/terminal. hold는 cancel이 필요하다. 한 파일은 한 세션·한 NPC의 순차 작업이며 최대 1000항목이다. 미종결 작업은 incomplete_trace다. unknown은 조정기 상태이며 엔진 terminal이 아니다.

중복 이벤트는 검사기가 오류로 표시한다. 실서비스 수신자는 상태 변경 없이 폐기해야 한다. 동일 command 재전송은 duplicate로 반환되며 다시 실행하지 않는다. 감사 장부가 실제 실행을 대신하지 않는다.
