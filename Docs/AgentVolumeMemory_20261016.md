# AI별 Volume 관찰과 경험 기억 — 2026-10-16

사용자 요청: AI가 들어간 Volume 안의 정보만 알고, 나가도 이전 경험은 기억한다. 사용자가 빌드하므로 이번 작업에서는 Unreal 빌드·에디터 실행·네이티브 자동화 시험을 실행하지 않았다.

## 동작

| 상황 | AI가 받는 데이터 |
|---|---|
| 아직 방문하지 않은 방 | 객체·태그·상태·행동 이력 비공개 |
| AI Pawn의 원점이 Volume에 들어옴 | 그 공간의 관찰 가능한 객체와 현재 상태 공개 |
| 방 안에서 레버 조작·상태 변화 발생 | AI별 경험 기록에 추가 |
| 방에서 나감 | 현재 목록에서 빠지고 마지막으로 본 위치·상태를 기억 |
| AI가 없는 방에서 레버·문이 바뀜 | AI 기억을 갱신하거나 조작 경험을 추가하지 않음 |
| 다시 들어옴 | 현재 상태를 새 기준점으로 관찰. 부재 중 원인을 봤다고 기록하지 않음 |
| Volume 두 개에 동시에 들어 있음 | 두 공간의 합집합 공개 |
| 모든 Volume 밖에 있음 | 현재 객체는 없고 기억 유지. 조정기에는 대기 후보만 제공 |

기존 기록기의 기본 0.1초 샘플과 명시적인 `Refresh Observation` 호출에서 위치를 검사한다. 카메라 시야·벽 가림 검사가 아니라 **공간에 들어왔을 때 정보를 공개하는 방식**이다. AI와 객체 모두 Actor 원점 기준이다. 샘플 사이의 아주 짧은 출입은 놓칠 수 있다. 실행 대상은 샘플 사이에도 실제 공간 포함 여부를 다시 검사한다.

`AdditionalActors`로 전역 기록에 포함한 외부 객체도 AI의 현재 공간 밖이면 공개하지 않는다. `IgnoredActors`와 기존 관찰 제외 정책을 유지한다. 겹친 공간 중 하나에서 허용되는 객체는 관찰할 수 있으므로 여러 방 전체를 덮는 거대한 Volume을 중복 배치하지 않는다.

## 빌드 후 Unreal 설정

1. 각 스테이지에 **PuzzleContextVolume**을 배치하고 `Automatic Observation`을 켠다.
2. AI, 레버, 문, 생성될 다리 등 관찰할 객체의 **원점**이 들어오도록 `PuzzleBounds`를 조정한다. `PuzzleId`를 직접 쓴다면 `Stage_01`, `Stage_02`처럼 서로 다르게 지정한다. 기본값이면 Volume별 자동 ID가 생긴다.
3. **AI 캐릭터 BP → Add Component → Puzzle Agent Memory**를 하나 추가하고 Compile/Save한다. 플레이어나 레버 BP에 붙이는 컴포넌트가 아니다.
4. `PuzzleLabAIBridge`를 쓴다면 `Companion`에 AI Pawn을 지정한다. 이 브리지는 Companion에 메모리 컴포넌트가 없으면 실행 중 자동으로 하나 추가한다. 수동 추가와 중복 생성하지 않는다.
5. 레벨 BP에 Begin/End Overlap을 따로 연결할 필요는 없다. 기존 Box는 충돌·Overlap 없이 위치를 검사한다. 기존 레버·문 이벤트도 유지한다.

**기존 T 키 테스트가 `Get All Actors Of Class(BP_LabLever)`를 쓴다면**, 그 탐색은 AI 입력과 별개이므로 다음처럼 바꾼다. 이번 작업에서 `.uasset`는 수정하지 않았다.

```text
T (Pressed)
  → AI Pawn 참조
  → Get Component by Class (Component Class = PuzzleAgentMemoryComponent)
  → Is Valid (유효하지 않으면 종료)
  → Refresh Observation                       [흰 실행 핀 연결]
  → For Each Loop                             [흰 실행 핀 연결]
       Array ← Get Currently Observed Actors  [같은 컴포넌트 Target]
       Loop Body → Cast To BP_LabLever (Object = Array Element)
                  → 기존 CanUse (Pawn = AI Pawn)
                  → 기존 대상 선택 / AI MoveTo / 도착 후 TryInteract
```

`Get Currently Observed Actors`는 순수 노드라 흰 실행 핀이 없다. 출력 배열을 `For Each Loop.Array`에 연결한다. 레버 외의 객체도 들어 있으므로 Cast 실패 항목은 건너뛴다. **기존 CanUse 검사는 유지한다.** 이 배열 자체가 조작 권한·도달 가능성을 보장하지 않는다. 거리순 선택은 수동 T 키 시험용이고, 행동 AI는 조정기가 제공하는 현재 후보에서 선택한다.

JSON 확인은 `디버그 키 Pressed → Refresh Observation → Print String`으로 연결하고, `Get Agent State Json` 출력을 Print String의 In String에 연결한다. 전체 JSON은 길어 Output Log나 아래 파일로 확인하는 편이 낫다. `Get Agent Directory`로 저장 폴더를 얻는다.

## 데이터와 연결 경계

```text
Saved/AI/Sessions/<기록 세션 ID>/
  CurrentState.json                  전역 연구·디버그 관찰
  Observations.jsonl                 전역 연구·디버그 사건
  Agents/<AI entity ID>/
    CurrentState.json                AI의 현재 관찰 + 마지막 관찰 기억
    Experiences.jsonl               그 AI가 직접 관찰한 경험
```

AI별 JSON의 `entities`는 현재 관찰, `remembered_entities`는 마지막 관찰이다. `last_seen_game_time`은 게임 내 시각이다. 경험에는 범위 전환, 객체 첫 관찰/변화/관찰 종료, 조작 시도·결과가 들어간다. `entity_unobserved`는 범위에서 사라졌다는 뜻이며 파괴 확정이 아니다. 일반 Pawn의 연속 이동은 퍼즐 경험을 밀어내지 않도록 사건으로 누적하지 않는다.

`PuzzleLabAIBridge`는 Companion의 메모리를 입력으로 사용한다. `visibility=remembered`인 객체의 현재 Actor 좌표나 상태를 읽지 않는다. 색상·종류·조작 주체와 마지막 관찰 방도 전달한다. 플레이어 기준 상대 위치는 플레이어도 같은 관찰 범위에 있을 때만 제공한다. **현재 범위 객체만 실행 후보**가 되며 과거 객체를 원격 조작할 수 없다. 이동 중 대상이 범위를 벗어나면 실행을 중단한다.

조정기 계약의 선택 필드 `observation.agent_context`에는 AI ID, 기록 세션, 현재 범위, 누락 개수, 압축한 경험이 들어간다. 일반 행동 모델에도 전달한다. `SessionEvidenceReader`는 이 필드가 있으면 AI별 경험만 사용하고 전역 파일로 되돌아가지 않는다. 같은 객체라도 입장 전 사건을 가져오면 안 되기 때문이다. 이 모드에서는 조정기의 전체 `initial_scene` 주입도 건너뛴다. 구형 맵 계약과 전역 연구 기록 경로는 유지했다.

이것은 **대화 AI + 행동 AI** 구성에서 일반 코드가 담당하는 기억이다. 모델 가중치 학습, 색상별 효과 정답 지정, 다단계 자동 계획을 새로 구현한 것은 아니다. 태그와 실제 BP 권한 검사는 별개다. 기존 Device 직접 호출과 BP `CanUse` 차이는 [기존 설정 문서](LevelObservationSetup.md)를 따른다. 전역 Navigation·스테이지 통지 전체를 AI 입력에 복사하지 않는다.

## 수명과 상한

- 같은 Pawn·기록 세션에서 방을 나가도 기억한다. 웹소켓 재연결만으로 지우지 않는다.
- 새 Play, Pawn 교체, 새 기록 세션에서는 새 기억을 시작한다. 저장 파일은 남지만 과거 Play의 자동 불러오기는 없다.
- 메모리 내 객체 스냅샷 최대 4,096개, 최근 사건 128개. 경험 파일은 기록된 사건을 계속 보존한다. 쓰기 실패는 `io_error`로 표시하고 메모리 관찰은 계속한다.
- 모델에는 현재 관련 객체 최대 60개와 최근 과거 객체를 합쳐 최대 70개, 관련 경험 최대 16개/상세 합계 7,000자를 보낸다. 전송 상한에서는 오래된 객체 기억·경험부터 입력에서 줄이고 누락 개수를 표시한다. 입력에서 빠져도 그 이유로 컴포넌트 객체 기억·디스크 경험이 삭제되지는 않는다.
- 현재 객체 자체가 기존 전송 상한을 넘으면 관찰 오류를 반환한다. 모든 과거 경험을 검색해 재주입하는 장기 기억 검색기는 아직 없다. 동시 관찰된 조작과 변화만으로 인과관계를 확정하지 않는다.

## 검증·후속 확인

직접 실행: Node v24.22.0, `node --test LiveDemo/test/*.test.mjs` **135개 통과 / 0 실패**. [실행 로그](Evidence/AgentVolumeMemory20261016/node-tests.txt). 계약 스키마도 재생성했다. 새 검사는 범위별 기억 전달, 전역 로그/초기 맵 정보 우회 차단, 밖에서도 기억 사용, 잘못된 범위 입력의 전역 로그 fallback 금지, 기억 객체 실행 후보 거절을 확인한다. 외부 모델·GPT Live·Unreal 실플레이 성공을 뜻하지 않는다.

추가했지만 실행하지 않은 Unreal 시험: `Capstone.CausalDiscovery.AgentVolumeMemory`, 확장한 `Capstone.CausalDiscovery.PuzzleLabAIContract`. 두 방, AdditionalActors 우회, 조작 기억, 부재 중 변화, 재입장, 겹친 Volume, 기록 중단/재시작, 모델 입력·후보를 검사하도록 작성했다. **C++ 컴파일·네이티브 시험은 미검증**이다. 설치 엔진 파일 UE 5.8.2 / CL 56702186, 기준 HEAD `cdc1b1521d555a9a9e23f49c98114d4017618539`의 기존 미커밋 변경 위에서 작업했다.

빌드 후 직접 시험:

1. 서로 떨어진 A방·B방에 레버를 하나씩 두고 AI는 A에 배치한다. AI별 JSON에는 A만 있어야 한다.
2. A 레버를 켠 뒤 AI를 밖으로 이동한다. A는 `remembered_entities`에 켜진 상태로 남아야 한다.
3. AI가 없는 동안 플레이어가 A를 끈다. AI 기억은 켜진 상태를 유지하고 그 조작 경험은 없어야 한다.
4. B로 들어가면 B를 새로 관찰하면서 A의 마지막 기억을 유지해야 한다.
5. A로 돌아오면 실제 꺼진 상태를 새로 보지만 부재 중 누가 조작했는지는 새 경험으로 생기면 안 된다.

학기 지식관리 폴더 `../게임캡스톤디자인`은 이 PC에 없어 해당 대장은 갱신하지 못했다. 구현·검증 기록은 이 저장소에 보관했으며 외부 공유·백업·커밋은 수행하지 않았다.

## 2026-10-16 실제 저장 데이터의 Volume별 점검

사용자의 플레이 후 생성된 세션 `3D7031D9-445C-B7EB-5697-D0B235366558`을 직접 읽었다. 맵은 `/Game/Maps/LV_Test1016`, 전역 마지막 표본은 게임 시간 약 48.35초, recording=false이며 sample_valid=true다. 이는 종료된 실행의 저장 자료다. 실제 플레이를 도구로 조작하거나 새로 실행하지 않았다.

| Volume 표시명 | 마지막 표본의 객체 수 | 주요 퍼즐 객체 |
|---|---:|---|
| PuzzleContextVolume | 7 | 노란 레버 2개, 바닥/벽 4개, PlayerStart |
| PuzzleContextVolume2 | 21 | 갈색 레버 3개, 노란 레버 2개, 다리 3개, 마지막 문, AI/플레이어, 바닥/벽 및 NavMeshBoundsVolume |

`entities[*].scope_ids`의 포함 여부로 묶었다. 겹친 Volume에 속한 객체는 양쪽에 나타날 수 있다. 원본 state 전체를 보존한 정렬 JSON과 필요한 사건을 [근거 폴더](Evidence/VolumeInspection20261016/3D7031D9-445C-B7EB-5697-D0B235366558/Index.json)에 저장했고 멤버십·개수 일치를 검사했다.

- [첫 방 추출값](Evidence/VolumeInspection20261016/3D7031D9-445C-B7EB-5697-D0B235366558/Volume1.json)
- [두 번째 방 추출값](Evidence/VolumeInspection20261016/3D7031D9-445C-B7EB-5697-D0B235366558/Volume2.json)
- [AI 마지막 저장 표본](Evidence/VolumeInspection20261016/3D7031D9-445C-B7EB-5697-D0B235366558/AgentLastSnapshot.json)
- [조작·결과·스테이지 사건](Evidence/VolumeInspection20261016/3D7031D9-445C-B7EB-5697-D0B235366558/ActionsAndStages.json)

AI 마지막 저장 표본은 현재 scope=두 번째 방, entities=21, remembered_entities=7, experience_sequence=78이다. 첫 방 데이터가 기억으로 남고 두 번째 방이 현재 관찰로 분리되는 저장 결과를 확인했다. AI 파일에는 recording=true가 남아 있으나 전역 종료 파일은 false이므로 지금도 실행 중이라고 해석하면 안 된다. 이 표본으로 모든 부재 중 변화/재진입/중단 처리의 정확성을 검증한 것은 아니다.

확인한 데이터와 한계:

- 레버 7개의 색·주체 태그와 Device.bDeviceActive=True가 추출됐다. 다리 3개는 bBridgeDeployed=True 및 QueryAndPhysics가 기록됐다. 메시 충돌 형상이나 실제 통과 성공까지 이 값으로 증명하지 않는다.
- 조작 사건 7개, 결과 7개, 스테이지 시작 2개, 첫 스테이지 완료 1개가 있다. 두 번째 스테이지 완료 사건은 이 세션에 없다.
- 첫 번째 문이 전역 마지막 추출 목록에 없다. 문 Actor 원점의 Volume 포함과 관찰 제외 설정을 확인해야 하며 원인은 아직 확정하지 않았다.
- 마지막 문은 public_metadata.kind=unknown이다. 문임을 공개하려면 Actor Tags에 Observation.Kind.Door를 설정한다. 같은 문에서 PuzzleCondition.bIsSatisfied=True지만 bDoorOpen=False이므로 해당 BP 변수 갱신이 실제 문 동작을 반영하는지도 확인해야 한다. 변수 false만으로 실제 문이 닫혀 있다고 판정하지 않는다.
- navigation.coverage_status=no_tagged_targets, queries=[]이다. 현재 자료에는 경로 질의 표본이 없다. 실행기의 내부 경로 검사를 전역 관찰에 기록된 경로 데이터로 혼동하지 않는다.
- 전역 원본은 아직 바닥·벽·PlayerStart·NavMeshBoundsVolume도 포함한다. 태그가 붙은 상호작용 객체만 추출하는 구성은 아니다. 모든 레벨/BP 속성 또는 정답 인과관계가 추출되는 것도 아니다.

기존 C++/자동화 시험의 미실행 기록과 위 사용자 실행 산출물 점검은 범위가 다르다. 이 점검에서 재빌드·테스트 실행·BP 변경은 하지 않았다. Saved 원본은 그대로 두고 선별 자료와 원본 표본 SHA-256을 위 근거 폴더에 보관했다.
