# Volume 밖 플레이어 위치로 이동 — 2026-10-30

**10/30 통합 후속:** Editor/Game 빌드와 `Capstone.CausalDiscovery.PuzzleLabPlayerLocation`을 포함한 native/PIE 24개를 직접 통과했다. 격리 시험 World의 PlayerController 등록을 보완했다. 실제 사람의 방 간 호출 플레이는 별도다. [최신 통합·검증 범위](../LiveDemo/docs/coordinator/MAIN_INTEGRATION_AND_TRANSCRIPTION_20261030.md). 아래 검증 수치는 작성 단계의 이력이다.

## 요청과 변경

사용자가 확정한 예외: 레버·문·퍼즐은 현재 Volume에서만 관찰하되, 플레이어에게 오라는 명령은 다른 방에서도 실행할 수 있도록 한다. 실행 시작 시점의 플레이어 위치로 한 번 접근하며 지속 추종은 아니다. 대화 AI와 행동 AI 두 개 및 기존 v1 실행 계약을 유지한다.

- `PuzzleLabAIBridge`가 현재 첫 번째 PlayerController의 유효한 플레이어 Pawn을 별도 이동 대상으로 제공한다. 같은 Pawn의 기존 관찰/기억 레코드는 중복하지 않는다. 이름·ID·위치와 공개 출처/역할/이동 방식만 전달하고, 플레이어가 있는 방의 다른 객체나 BP 속성을 추가 공개하지 않는다.
- `state.role=player`, `observation_scope=player_location_exception`, `movement_mode=snapshot_at_dispatch`로 출처를 명시한다. v1의 `visibility=visible`은 현재 제공된 정보라는 뜻이며 카메라 시야나 새 방 관찰을 의미하지 않는다. 대화용 맵 정보에도 이 예외를 표시한다. AI의 `active_scope_ids`와 경험 저장 방식은 변경하지 않는다.
- 플레이어에게는 `move_to`만 제공한다. 모델 대기 중 위치 변화는 플레이어 이동 후보의 guard/Node 재검증을 무효화하지 않는다. Pawn 교체·제어 상실·후보 제거·guard 변경은 계속 거절한다. 일반 객체의 위치·상태 검사에는 예외를 적용하지 않는다.
- 실행 시 최신 플레이어 위치에서 AI 쪽으로 약 120cm 떨어진 접근 지점을 계산하고 기존 NavMesh 투영·완전 경로 검사로 이동한다. 목적지는 고정되므로 이후 플레이어가 움직이거나 Volume을 나가도 그 사실만으로 실패하지 않는다. Pawn 파괴·교체/제어 상실 및 실제 경로 실패·취소는 여전히 처리한다. 목적지에 도착해도 현재 플레이어 옆에 있다고 단정하지 않고 실행 시작 시점 위치 도착으로 보고한다.
- 행동 모델의 후보에 플레이어 역할을 명시하고 한국어/영어 호출 설명과 예시를 추가했다. 일반 코드가 자연어를 해석해 특정 행동을 강제하지 않는다. 모델이 요청을 정확히 선택하는 성능은 실제 모델 시험이 필요하다.

## 적용 및 에디터 시험

1. Play를 종료하고 C++을 사용자 환경에서 빌드한다. 실행 중인 Node 조정기도 종료 후 새로 시작해야 한다. 자동 서버라면 Play 종료 후 10초 이상 기다리고 다시 시작한다. 미종결 추론이 있으면 모델 작업 종료도 먼저 확인한다.
2. 기존 `PuzzleLabAIBridge.Companion`, 두 Volume과 레버 설정을 유지한다. 새 TargetPoint, 문 컴포넌트, 레버 태그, Level BP 노드는 필요 없다.
3. 첫 방 문을 연 뒤 AI는 Stage_01에 둔 채 플레이어만 Stage_02로 이동한다. 연결된 NavMesh가 두 방 사이를 통과하는지 확인한다.
4. `Tab → Move to my position. → Enter` 또는 `내 옆으로 와.`를 한 번 입력한다. AI가 도착할 때까지 플레이어가 서 있으면 옆으로 오는 것을 쉽게 확인할 수 있다.
5. `coordinator.decision_input`에서 AI scope는 Stage_01이고 플레이어의 위 예외 레코드 및 move_to 후보가 있는지 확인한다. 아직 Stage_02 레버가 새로 공개되면 안 된다. K/에이전트 CurrentState는 방 기반 기억이므로 플레이어를 remembered로 표시할 수 있다. 별도 이동 예외는 조정기로 보내는 관찰에 추가된다.
6. `coordinator.execution_command`가 플레이어 ID를 대상으로 하는지, 결과가 `arrived=true`인지 확인한다. AI가 Stage_02에 진입한 뒤 해당 방 레버가 관찰돼야 한다.
7. 플레이어가 이동 중 자리를 바꿔도 AI는 이전 목적지로 간다. 다시 부르면 새 위치로 이동한다. 문을 닫거나 다리를 제거해 완전 경로가 없을 때는 실패해야 하며 순간 이동이나 다른 레버로의 대체 이동을 성공으로 판정하지 않는다.

## 검증 범위

- Node 계약·모델 어댑터·조정기·v2 호환 관련 65개 시험 통과. 모델 응답은 fake fetch이며 실제 Qwen/Gemma 성공 결과가 아니다.
- C++ 자동화 `Capstone.CausalDiscovery.PuzzleLabPlayerLocation` 추가: 방 밖 플레이어 공개, 다른 방 레버 비공개, 위치 변경/관찰 구역 전환 시 guard 유지, 제어 상실 거절, 새 방 진입 후 관찰, 중복 레코드 방지를 검사한다. 이번 작업에서는 사용자 요청에 따라 C++ 빌드 및 네이티브/PIE 실행을 하지 않았다.
- 전체 Node 회귀 **303개 통과 / 0 실패**. `node --test --test-timeout=30000 test/*.test.mjs`로 실제 모델 대신 시험용 응답·임시 localhost 서버를 사용했다. 최초 샌드박스 실행은 로컬 소켓 시험 실패로 중단하고 localhost 허용 환경에서 재실행했다. 임시 전체 출력: `Saved/player-location-node-tests.log`.
- 대화용 공개 출처 표시의 마지막 변경 후 관련 `puzzle-lab-actions`·`coordinator-game-context` **27개 재통과**. 변경 파일의 `git diff --check` 통과.
- 10월 30일 02:11 사용자 빌드 로그에서 C++ 오류를 확인해 수정했다. UE 5.8의 `GetPawn()` 반환값을 `.Get()`으로 raw pointer로 변환하고, 새 자동화 테스트에 기존 테스트와 같은 private 파일 출력 제어 접근 권한을 부여했으며, `MakeShared`의 `TSharedRef`를 직렬화에 직접 전달한다. 수정 후 재빌드 성공은 아직 확인하지 않았다.
- 형제 `../게임캡스톤디자인/지식관리` 경로가 없어 학기 문서 연결은 하지 못했다. 구현 기록은 이 문서에 보관한다. 기존 사용자 BP·맵 변경과 보고서 삭제를 보존하며 커밋/푸시는 하지 않는다.

## 후속: 레버 조작 대신 접근을 선택한 모델 응답

사용자 재빌드의 UBT 로그 `Result: Succeeded` 및 02:15 새 조정기 실행을 확인했다. 그러나 02:15:56과 02:17:33의 `Interact with Lever_01 once.`는 모두 AI용 레버와 interact 후보가 제공됐는데 Qwen이 `move_to` + `desired_device_active=false`를 반환했다. 02:17:23/02:19:06의 completed는 접근 완료이며 장치 호출이 없었다. 거리/권한 검사 실패로 판정하지 않는다.

Node 어댑터에 동일 대상의 이동/1회 조작 대조 예시와 영어 지침을 보완했다. interact는 접근을 포함하며, 상태 지정 없는 1회 조작은 현재 장치 상태를 목표 상태로 복사하지 않도록 명시한다. 기본 프로필에서 이동·대기·발판 점유와 장치 목표 상태(true/false)를 함께 반환하면 실행 대신 확인 질문을 돌려준다. 일반 코드가 자연어로 조작 의도를 판정하거나 move_to를 interact로 강제 변환하지 않는다. 따라서 문법적으로 일관되지만 의도가 잘못된 모델 선택까지 전부 차단하는 기능은 아니다.

이 후속은 Node만 변경하므로 C++ 재빌드 없이 조정기 서버 재시작으로 적용한다. 관련 모의 테스트 18개 및 전체 Node 회귀 **304개 통과 / 0 실패**. 실패했던 두 번째 요청의 관찰을 실제 로컬 Qwen에 한 번 재입력했으나 130초 후 `model_transport_unconfirmed`로 종료됐다. 따라서 수정 후 실제 모델의 interact 선택 개선은 미검증이며, 게임에는 재생 결과를 전송하지 않았다. 응답 지연 문제는 남아 있다. 임시 결과는 `Saved/interaction-selection-model-result.json`, 전체 회귀 출력은 `Saved/interaction-selection-all-tests.log`에 있다.
