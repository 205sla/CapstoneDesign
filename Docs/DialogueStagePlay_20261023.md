# LV_Test1016 대화·텍스트 플레이 전환 — 2026-10-23

**2026-10-30 후속:** 플레이어 위치만 Volume 제한의 예외로 제공하는 이동을 구현했다. 아래의 방 이동 제약은 이전 버전 설명이다. 새 C++ 빌드와 Node 재시작 후 [현재 적용·시험 안내](PlayerLocationMovement_20261030.md)를 따른다. 실제 플레이 검증은 대기 중이다.

## 후속: 입력 복귀 수정과 커밋 전 확인

현재 NPCCommandWidget 소스는 전송 시 입력을 비우고 CloseInput을 호출한 뒤 요청을 전달한다. CloseInput은 게임 입력 모드와 뷰포트 포커스를 복구하며, 별도의 '닫고 게임으로' 버튼도 추가됐다. 사용자가 입력 후 플레이어 조작 문제 해결을 보고했다. 2026-10-23 13:39:34 UnrealBuildTool 로그의 `Result: Succeeded`를 읽어 확인했으며 에이전트가 빌드를 실행한 것은 아니다. 모델 대기·이전 요청 미종료 상태의 재접속 문제는 이번 수정에 포함되지 않는다.

보고용 CurrentState.pretty.json은 원본 사본에 들여쓰기만 적용했다. JSON 파싱 결과의 동등성과 보존 원본 SHA-256을 확인했다. 게임의 압축 저장 방식, 모델 입력 계약, 원본 Saved 파일은 바꾸지 않았다. 현재 작업 트리의 문/AI Blueprint 및 LV_Test1016 맵 변경도 함께 보관하되, 바이너리 BP 그래프의 전체 변경 내용을 직접 검증한 것으로 표현하지 않는다. 로컬 .env는 커밋 대상에서 제외한다.

## 후속: 실제 저장 파일로 보고 근거 확인

보고 이미지 요청에 따라 세션 `4146D248-4F45-948A-B86E-E1AEF60BCA88`의 AI별 최종 CurrentState.json(수정 시각 2026-10-23 13:04:56)을 직접 읽었다. 앞서 붙여준 K 출력보다 뒤 시점의 기록이다. active_scope_ids는 Stage_02이고 model_context.related_episodes에 Stage_01의 experience:14와 experience:11이 포함된다. 따라서 **방 사이 경험 보관과 관련 경험 검색 결과는 확인**했다. 실제 모델이 이 입력을 받아 활용한 성능은 별도다.

갈색 레버 experience:49에는 accepted와 다리의 bBridgeDeployed False→True, visible false→true, collision NoCollision→QueryAndPhysics가 함께 기록됐다. experience:64에는 두 번째 방의 door 변화가 있으나, 첫 번째 방의 두 경험에는 여전히 lever 변화만 있다. 고정 순서 시험의 관찰 기록이므로 인과 확정·자율 클리어로 표현하지 않는다.

원본 사본과 SHA-256, 원본 값에서 필드/항목만 선택한 JSON 및 보고용 PNG를 [실제 JSON 근거 폴더](Reports/20261023/actual-json/)에 보존했다. PNG는 JSON 텍스트 렌더링이며 에디터 캡처 또는 생성형 삽화가 아니다. [방 사이 검색](Reports/20261023/actual-json/01-cross-room-retrieval.png), [갈색 레버·다리 변화](Reports/20261023/actual-json/02-lever-bridge-experience.png). 게임 소스·BP·맵·실행 상태는 변경하지 않았다.

## 확인한 근거와 남은 검증

- 사용자 제공 K 로그: `active_scope_ids=[Stage_01]`, `experience_sequence=16`. 관련 경험 2개는 AI/플레이어의 노란 레버 조작이며 둘 다 accepted다. 두 경험 모두 observed_before에 레버 2개만 있고 changes에도 레버만 있다. 문 개방 경험 및 Stage_02에서 Stage_01 경험 재사용을 이 로그로 입증할 수 없다.
- 이후 고정 실행기 로그는 갈색 AI/플레이어/AI와 마지막 노란 레버 단계까지 진행했다. 출구 이동에서 `(90,-11280,260)` 주변 NavMesh가 없다고 보고했고 PIE가 종료됐다. 두 캐릭터 출구 도착/완료 로그는 없다.
- 직접 확인: Node v24.22.0, `LiveDemo/node_modules/ws` 존재. `http://127.0.0.1:1234/v1/models`의 읽기 전용 조회가 `qwen3-4b-instruct-2507`과 임베딩 모델 ID를 반환했다. 실제 추론 성공·로드 상태·음성 연결 성공을 확인한 것은 아니다.
- 없던 로컬 `LiveDemo/.env`를 `COORDINATOR_MODE=unreal`, `ACTION_MODEL_PROTOCOL=auto`, `ACTION_MODEL_ID=qwen3-4b-instruct-2507`로 생성했다. URL은 Companion의 LLMActionComponent 설정을 hello에서 읽는다. `.env`는 Git 제외이며 API 키를 넣지 않았다.
- 이번 작업은 설정·안내·제공 로그 분석이다. C++/BP/맵 변경, 빌드, 모델 추론, Unreal 실행은 하지 않았다. 직전 C++ JSON 빌드 수정은 별도 미커밋 변경으로 보존했다. 형제 학기 문서 폴더가 없어 이 구현 문서에 기록한다.

## 에디터 연결 순서

1. PIE를 중지하고 현재 맵의 `BP_StageRouteTest` 인스턴스에서 Auto Start를 끈다. Level Blueprint BeginPlay/다른 이벤트에서 Start Test를 호출한다면 그 호출도 해제한다. 액터를 남겨도 되지만 테스트를 시작하지 않는다. 같은 AI에 고정 실행기와 모델 브리지를 함께 실행하지 않는다.
2. AI BP에 NPCCommandComponent가 하나 있는지 확인하고 Show Command UI를 켠다. LLMActionComponent가 있으면 재사용하며 없으면 에디터에서 추가해 설정을 노출한다. Server URL은 `http://127.0.0.1:1234/v1/chat/completions`, Model Id는 `qwen3-4b-instruct-2507`로 맞춘다. 이는 조회한 서버와 프로젝트의 기존 chat-completions 연결 규격이며 실제 추론은 후속 시험이다.
3. Auto Possess AI는 Placed in World or Spawned, AI Controller Class는 기존 정상 이동하던 클래스를 유지한다. 기존 PuzzleAgentMemory는 중복 추가하지 않는다. 다른 BeginPlay/BehaviorTree/T 키의 자동 MoveTo가 AI를 동시에 제어하지 않도록 한다.
4. C++ Classes → CapstoneDesign → PuzzleLabAIBridge를 맵에 하나 배치한다. Details → Puzzle Lab / AI → Companion에 그 AI 인스턴스를 지정한다. 기존 CoordinatorPuzzleBridge/GPTLivePrintBridge를 중복 배치하지 않는다.
5. 브리지의 GPTLiveVoice 컴포넌트에서 Show Voice Panel, Auto Start Local Server를 켠다. Node Executable은 기본 설치 경로를 쓰므로 비워도 된다. 이 맵에서는 Play 때 패널이 표시된다. I 키 자동 생성은 LV_Kyungmin 전용이다.
6. Volume의 Automatic Observation을 켜고 첫 문의 Actor 원점과 레버 둘을 Stage_01 안에 포함한다. Expected Observed Actors에 이 셋을 넣고 Validate Observation Setup으로 경고를 확인한다. 문 Actor Tags에 Observation.Kind.Door가 있는지, Observation.Ignore 같은 제외 설정이 있는지 확인한다. Expected 배열 자체가 공개를 강제하지 않는다. bDoorOpen은 실제 문 진행도와 일치시킨다.
7. NavMeshBoundsVolume이 마지막 문 뒤 바닥까지 덮는지 P 표시로 확인한다. 실제 바닥 높이, 충돌, 생성되는 다리의 내비게이션 반영과 Dynamic 갱신을 점검한다. 로그의 출구 좌표가 바닥의 이동 가능한 영역에 대응하는지 확인한다. 로그만으로 원인을 높이/범위/충돌 중 하나로 확정하지 않는다.
8. 레버에 서로 다른 중립적인 Outliner 라벨을 지정한다(예: Lever_01~Lever_07). 색상과 조작 권한은 기존 Observation.Color.*, Observation.Use.* 태그를 유지한다. 레버마다 새 CommandTarget을 추가할 필요 없다.

## 텍스트부터 시험

- Play 후 서버/Unreal connected를 확인한다. 패널의 API 없이 문자 출력 테스트는 게임 명령 입력이 아니다. 게임 화면 클릭 → Tab → 명령 입력 → Enter로 제출한다. 모델 서버만 준비되면 음성 API 키 없이 텍스트 행동을 시험할 수 있다.
- 첫 방: AI 전용 노란 레버 라벨로 `Lever_01과 한 번 상호작용해`를 입력한다. 이동→장치 조작→accepted/실행 완료를 확인하고 사람이 자신의 레버를 E로 켠다. 색상만으로 대상이 모호하면 라벨을 명시한다.
- 방 이동: AI가 관찰 가능한 곳에 플레이어가 서서 `내 옆으로 이동해`를 사용한다. 이 명령은 지속 추종이 아니라 현재 위치를 향한 1회 이동이다. AI가 아직 Stage_01에 있는데 플레이어가 완전히 Stage_02로 나가면 플레이어가 실행 후보에서 빠질 수 있다. 출입구에만 작은 공통 관찰 구간을 두고 둘이 그 구간에서 이동한 뒤 다음 방으로 진입시키는 방식으로 시험한다. 공통 구간에 서면 두 scope가 모두 공개되는 점을 고려해, 관련 경험 재사용 검사는 완전히 Stage_02로 들어간 후 한다.
- 두 번째 방: 현재 접근 가능한 AI 갈색 레버 조작 요청 → 사람이 갈색 레버 E 조작 → 다리 갱신 확인 → 다음 AI 갈색 레버 조작 요청 → AI 노란 레버 조작 요청 → 사람 노란 레버 E 조작 순으로, 한 행동의 결과를 확인한 뒤 다음 명령을 보낸다. 플레이어 전용 레버는 AI interact 후보에서 제외된다.
- 끄려는 의도가 아니라면 이미 켜진 Toggle 레버에 같은 명령을 반복하지 않는다. `멈춰`/`정지`는 진행 중 행동 취소 요청이며 이미 생성된 다리를 되돌리는 동작이 아니다.
- 현재 모델 경로는 한 요청에 한 행동을 결정한다. 전체 스테이지를 한 번의 명령으로 자동 계획·완료하는 기능을 검증한 것으로 표현하지 않는다.

## 음성으로 전환

기존 음성 패널의 가려진 API 키 칸에 키를 입력하고 음성 연결을 누른다. Live connected/마이크 ON 확인 후 명령하고, 인식된 게임 요청 후보의 내용이 맞으면 게임 요청 확정을 누른다. 음성 대화 자체와 게임 실행 확정은 별도다. 텍스트와 음성의 실행 요청은 같은 조정기/행동 모델/브리지로 이어진다. 이 단계는 실제 유효한 키·마이크·모델 시험이 필요하며 이번에는 실행하지 않았다.

## 완료·기억 판정

- K 출력은 기억을 조립할 수 있다는 확인이고 실제 행동 모델이 받은 입력 자체를 증명하지 않는다. `Saved/GameplayDiagnostics/<run>/events-*.jsonl`의 decision_input과 실행 결과를 함께 확인한다. 큰 기록의 생략 표시도 확인한다.
- Stage_02 내부에서 K를 눌러 active_scope_ids가 Stage_02, related_episodes의 scope_ids가 Stage_01인 항목을 찾는다. 해당 detail.changes에 첫 문의 변화가 있어야 문 결과를 포함한 재사용 후보라고 할 수 있다.
- 자동 실행기를 끄면 그 실행기가 담당하던 ExitZone 완료 판정과 scripted_stage_02 완료 통지도 실행되지 않는다. 마지막 문 통과를 플레이 성공으로 확인할 수 있지만, 정식 클리어 UI/RecordStageEvent는 별도의 출구 BP에서 두 Pawn의 실제 도착을 검사하도록 연결해야 한다. 모델의 레버 조작 completed를 레벨 전체 클리어로 사용하지 않는다.
