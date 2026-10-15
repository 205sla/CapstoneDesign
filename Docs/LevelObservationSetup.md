# 레벨 관찰 데이터 구성과 검증

**2026-10-16 후속 — AI 공개 범위:** 아래 추출기는 전역 연구 기록이다. AI 입력은 [AI별 Volume 관찰·경험 기억](AgentVolumeMemory_20261016.md)으로 현재 들어간 공간과 마지막 관찰 기억을 분리한다. 새 C++ 변경은 사용자 빌드 대기이며 아래 빌드 성공 보고는 이전 추출 확장에 관한 것이다.

에디터에서 따라 할 상세 순서는 [Unreal 설정과 Blueprint 노드 연결](LevelObservationBlueprintSteps.md)을 참고한다. 공통 Device 자동 기록과 직접 제작한 BP의 수동 기록을 구분한다.

2026-10-16 구현 기준. 노란 레버의 협력 개방, 갈색 레버의 길 생성과 이후 기믹을 기록하기 위한 추출 확장이다. 추출 목표는 객체·행동·변화·통행 가능 여부를 구분해 재생 가능한 근거를 남기는 것이다. 레버 효과의 정답 관계나 해결 순서를 추출기가 대신 작성하지 않는다.

**상태:** 2026-10-16 함수 이름 충돌 수정 후 사용자가 C++ 빌드 성공을 보고했다. 네이티브 시험과 Unreal 실플레이는 아직 미검증이다. 이 PC의 설치 `UE_5.8/Engine/Build/Build.version`은 **5.8.2 / CL 56702186**이며 다른 PC의 5.8.3 기록과 구분한다. 검사기 Python 모의 테스트 13개는 통과했다.

## 레벨에 추가할 정보

| 대상 | 추가할 것 | 역할 |
|---|---|---|
| 각 방 또는 관찰 영역 | `PuzzleContextVolume` | 객체 원점이 포함된 영역의 초기 상태와 변화를 자동 기록 |
| 각 레버 | 아래 Actor Tags 세 개 | 객체 종류·색상·조작 가능한 주체를 명시 |
| 문 앞과 다리 건너편 바닥 | `TargetPoint`에 `Observation.NavTarget` | 관측 중인 Pawn에서 해당 지점까지의 경로를 주기적으로 확인 |
| 직접 만든 상호작용 BP | 행동 전 `RecordAction`, 처리 후 `RecordActionResult` | 누가 무엇을 시도했고 수락·거절됐는지 기록 |
| 스테이지 시작·실제 완료 처리 | `RecordStageEvent` | 문 열림과 스테이지 완료를 구분 |

Volume은 기본 Automatic Observation=true로 둔다. 캐릭터·레버뿐 아니라 변화하는 문·다리·스폰 위치와 경로 확인 지점의 원점도 포함한다. 생성된 Actor 원점이 Volume 밖이면 보이는 메시가 안으로 걸쳐 있어도 수집되지 않는다. 기존 `AdditionalActors`는 필요한 외부 객체의 예외 포함용이다. 범위에서 빠진 이유와 실제 파괴는 아직 동일한 제거 표현이므로 제거를 곧바로 파괴로 해석하지 않는다.

### 레버의 Actor Tags

Details에서 **Actor → Tags**에 추가한다. 컴포넌트 태그나 Gameplay Tags가 아니다. 아래는 서로 다른 두 레버의 예시이며 색과 조작 권한은 독립적이다.

```text
노란 AI 레버
Observation.Kind.Lever
Observation.Color.Yellow
Observation.Use.AI

갈색 플레이어 레버
Observation.Kind.Lever
Observation.Color.Brown
Observation.Use.Player
```

색상은 Yellow, Brown, Red, Blue, Green, Orange, Purple, White, Black, Gray를 지원한다. 종류는 Lever, Button, Plate, Door, Bridge, Goal, Waypoint를 지원한다. 조작 주체는 AI, Player, Both, None 중 하나다. 지정하지 않은 값은 unknown이다. AI와 Player 두 태그를 동시에 붙이면 Both로 추측하지 않고 충돌로 보고한다. Lever 종류를 지정했는데 색상이나 주체가 없으면 누락을 보고한다.

태그는 작성자가 제공한 의미 정보다. 재질에서 색상을 인식하거나 태그로 실제 조작 권한을 강제하지 않는다. 실제 재질과 Color 태그, BP의 권한 검사와 Use 태그가 일치하도록 레벨을 구성해야 한다. 현재 `PuzzleDeviceComponent::Interact`에는 주체별 권한 제한을 새로 넣지 않았으므로 기존 공통 컴포넌트만 사용하면 Use.Player라도 AI 호출을 차단하지 않는다. 권한 제한은 게임 로직의 별도 작업이다.

현재 `PuzzleLabAIBridge`가 Device.Interact를 직접 호출하므로 BP에 추가한 별도 상호작용 함수의 권한 검사도 우회할 수 있다. 그 함수로 통하는 수동 입력의 권한 시험과, 후속 C++ 실행부의 권한 강제를 구분한다.

임의 태그 전체를 내보내지 않는다. `Observation.Effect.OpensDoor` 같은 효과 정답 태그는 지원하지 않고 경고를 남긴다. Actor 라벨이나 BlueprintVisible 변수 이름 자체에 정답이 들어 있으면 기존 자동 관측을 통해 보일 수 있으므로 중립적인 이름을 사용한다. 현재 일반 bool·숫자·enum 자동 관찰이 모든 BP 내부 변수를 공개 가능한 의미로 판별하는 것은 아니다.

### 경로 확인 지점

갈색 레버 시험에는 다리 건너편의 실제 보행 가능한 바닥이나 문 앞에 TargetPoint를 놓고 `Observation.NavTarget` 하나를 붙인다. 확인 지점은 출발 측에도 둘 수 있다. 레버의 원점이나 허공에 있는 다리 중심보다 바닥에 있는 별도 지점이 경로 해석에 적합하다. 태그가 없으면 경로 조회를 하지 않는다.

관측 집합의 Pawn과 태그 지점의 조합을 약 0.5 게임초마다 조회한다. 최초 수집 또는 대상 집합 변경 때도 조회한다. 최대 64개 조합을 기록하며 초과하면 `complete=false`와 `pair_limit_exceeded`를 표시한다. 상태 수집의 기본 간격은 별도로 0.1 게임초다. 이 빈도가 실제 맵의 프레임 시간에 주는 영향은 플레이 검증에서 측정한다.

| 상태 | 의미 |
|---|---|
| `reachable` | 조회 시점에 완전한 Nav 경로를 찾음 |
| `partial` | 목표까지 닿지 않는 부분 경로만 찾음 |
| `unreachable` | 탐색 가능한 시작·종점에서 경로 질의가 Fail을 반환 |
| `unknown` | Nav 시스템/에이전트 데이터 없음, 갱신·잠금 중, 시작·종점 투영 실패, 질의 오류 |

XY 100cm, Z 200cm 범위 안에서 시작·목표를 NavMesh에 투영한다. 투영 거리도 출력한다. 결과는 해당 에이전트 설정으로 계산한 경로이며 레버 조작 거리, 실제 보행 성공, 사람의 점프 가능성, 다리 물리 충돌의 증거가 아니다. 전역 NavMesh 조회이므로 시야 안 지형만으로 추론한 결과라고 표현하지 않는다. 관찰 공개 정책이 시야 기반으로 바뀌면 이 조회의 공개 범위도 다시 설계해야 한다.

### 행동과 스테이지 사건

기존 `PuzzleDeviceComponent`의 Interact는 수락·거절 결과를 자동 기록한다. 실제 점유가 변한 SetOccupant도 결과를 기록한다. 중복 Overlap이나 유효하지 않은 SetOccupant 호출은 기존처럼 상태를 바꾸지 않으며 새로운 행동 시도로 기록하지 않는다. 관찰 실패가 게임의 기존 반환값·장치 동작을 바꾸지는 않는다.

별도 BP는 다음 흐름을 붙인다. 대상 문이나 효과를 전달할 필요는 없다.

1. 조작 시도 직전 World의 `PuzzleObservationSubsystem`에서 `RecordAction(Self, Interact, 실제 조작 Actor)`를 호출하고 반환 ID를 해당 시도에 보관한다. 기본 Origin=interaction이다.
2. 기존 게임 로직에서 권한과 조건을 검사하고 수락하면 동작을 적용한다.
3. `RecordActionResult(ID, 수락 여부, 간단한 사유 코드)`를 한 번 호출한다. 예: `permission_denied`, `device_applied`. 수락은 장치가 입력을 받아들였다는 뜻이며 문 열림이나 클리어 성공 판정이 아니다. 비동기 결과는 완료 시점에 같은 ID로 통지한다.

`RecordAction`은 직전 상태를 샘플링한다. 결과 통지는 처리 후 상태를 샘플링한다. 지연된 변화는 이후 주기적 샘플에서 기록한다. 짧은 펄스가 샘플 사이에 켜졌다 꺼지면 주기적 관찰만으로 놓칠 수 있으므로, 그런 BP는 중요한 상태 전환 직후 `SampleNow`를 호출한다. 동시에 작동한 다른 장치가 있으면 변화의 원인을 자동으로 한 레버에 귀속하지 않는다.

결과 없는 상호작용은 `unresolved_action_count`에 남는다. 미해결 시도 4096개를 넘으면 새 interaction 기록을 거부하고 오류를 남긴다. 임의로 오래된 결과를 지워 정상인 것처럼 처리하지 않는다. 기존 BP에서 RecordAction만 연결했다면 결과 통지도 추가한다.

게임이 실제 스테이지 시작과 완료를 판정하는 위치에서 `RecordStageEvent(stage_01, false/true)`를 호출한다. 관찰기가 시작된 뒤 호출해야 한다. Volume 자동 시작은 BeginPlay 다음 틱이므로, 같은 BeginPlay에서 즉시 통지하면 아직 기록 중이 아니어서 false를 반환할 수 있다. 문 열림 이벤트만으로 완료 통지를 보내지 않는다. 맵 전환을 한다면 전환 전에 완료를 통지하고 새 월드에서 새 세션을 시작한다. 세션 간 학습 기억 적재는 별도 기능이다.

## 저장 계약과 수집 범위

기존 `Saved/AI/Sessions/<GUID>/CurrentState.json`, `Observations.jsonl`의 **schema_version=2** 구조를 유지하고 `observation_extensions_version=1` 필드를 추가했다. 기존 초기 InitialGameState JSON을 교체하지 않는다.

- 객체 `public_metadata`: color, kind, interaction_actor, navigation_target, valid, issues, 출처. 태그 변경은 updated_entities 전체 upsert로 재생된다.
- 객체 `runtime_agent_kind`: player / ai / unpossessed_or_other / not_pawn. 런타임 Controller 기준이며 조작 권한과 별개다.
- 상태: 기존 위치·회전·가시성·충돌에 Actor/Component scale, Actor collision_enabled, PrimitiveComponent bounds·registered·active를 추가했다. 메시 삼각형·모든 머티리얼·ISM 인스턴스별 변환을 덤프하는 기능은 아니다.
- `navigation`: 샘플 시각·상태·대상별 질의 결과. delta에 전체 값을 넣으며 샘플을 다시 만들기 전에는 직전 값과 시각을 유지한다.
- `action_result`: 원 action_event_id, source_key, accepted/rejected, 사유, 당시 sample_valid. `stage_started`/`stage_completed`는 게임 통지다.
- 현재 상태: last_event_sequence, unresolved_action_count, entities_with_metadata_issues. 기존 sample_valid·validation_error·io_error와 함께 검사한다.

위치·bounds 원점의 변화 임계값은 기존 위치와 같은 5cm, 회전은 2도다. bounds 크기는 0.1cm, scale은 벡터 차이 0.01을 사용한다. 누적 변화는 직전 보고값과 비교하므로 작은 이동이 계속되면 임계값을 넘을 때 기록한다. 임계값 이하 움직임의 정확한 물리 재생을 보장하지 않는다.

**현재 AI 연결부는 새 public_metadata와 navigation을 아직 전달하지 않는다.** 이번 범위는 추출·저장·검사다. 후속 조정기 연결에서는 허용된 필드만 전달하고, 실제 권한 검사·실행 후보·오래된 관측 거부를 함께 맞춰야 한다. 현재 자동 ID는 Actor 경로 기반이며 rename/respawn/맵 변경을 넘는 영구 객체 ID가 아니다. 스테이지 간 색상별 경험과 현재 객체 ID를 별도로 관리한다.

## 검증용 레벨과 완료 기준

첫 검증 레벨에는 노란 레버 2개, 문 1개, 갈색 레버 1개, 생성되는 다리 1개, AI·플레이어, 다리 건너편 TargetPoint를 둔다. 다음 각각을 독립적으로 시험한다.

1. 시작 상태에서 레버 색상·주체·각 객체 ID가 정확하고 중복·metadata issue가 없다.
2. 노란 레버 각각 단독 조작, 두 개 조작, 역순 조작에서 입력·수락·문 상태가 실제 결과와 일치한다. AND/순서 관계는 추출기가 정답으로 쓰지 않는다.
3. 다른 주체가 조작하면 실제 게임 로직이 거절하고 로그에도 rejected가 남는다.
4. 갈색 레버 전후의 메시 생성 또는 기존 컴포넌트 활성화·충돌 변화를 기록한다. Nav 갱신 중 unknown과 이후 reachable을 구분한다. 실제 AI·플레이어 통과도 별도 확인한다.
5. 연속·동시 조작, 지연 변화, 컴포넌트 제거, 객체 생성·범위 이탈, 같은 색상 두 객체를 시험한다.
6. 실제 완료 때에만 stage_completed가 남고, 종료된 기록을 재생하면 CurrentState와 일치한다.

먼저 Development Editor 전체 빌드 후 네이티브 `Capstone.CausalDiscovery.ObservationContract`, 기존 `VolumeOnly`, `TemporalDevices` 및 기존 인과 시험을 실행한다. 실제 맵 시험은 네이티브 격리 월드 시험과 별도로 필요하다. 이번에 빌드·실행하지 않아 해당 결과는 아직 없다.

기록을 멈춘 뒤 저장소 루트에서 검사한다. 원본은 수정하지 않는다.

```powershell
python Tools/validate_observation.py "Saved/AI/Sessions/<실제 GUID>" --strict
python -m unittest discover -s Tools -p test_validate_observation.py -v
```

검사기는 사건 순번·세션·revision·변경 전 값·객체 생성/제거·메타데이터 upsert·행동 결과 연결·최종 스냅샷 일치를 확인한다. 기록 중인 파일의 동시 읽기는 일시적 불일치가 있을 수 있으므로 최종 검증에는 종료된 세션을 사용한다. 검사 통과는 기록의 구조와 재생 일치이며 인과 학습·완전한 현실 상태 수집·실플레이 성공을 뜻하지 않는다.

## 이번 검증 결과

- 검사기 모의 시험 **13개 통과**: 정상 재생, 사건 누락, 변경 전 값 손상, 최종 상태 불일치, 결과 중복/다른 대상, 컴포넌트 필드 제거, 같은 ID의 객체 교체, 잘못된 경로 대상, 관찰 공백, 결과 미통지, 미종료, 잘린 JSON.
- 변경 전 저장 로그 **26개**를 읽기 전용 검사: **20개 오류·경고 없음**, **1개 재생 일치하나 종료 기록 없음**, **5개 기존 action_source_not_observed 오류 감지**. 이 검사는 새 C++가 생성한 로그나 새 엔진 검증이 아니다.
- 새 네이티브 시험은 태그 충돌·정답 태그 제외·메타데이터 변경·geometry·Nav 미준비 unknown·행동 수락/거절·결과 중복 거절·스테이지 통지를 다룬다. 실제 경로 생성·재빌드는 격리 시험의 검증 범위 밖이다.
- [검사 보고서와 입력 해시](Evidence/ObservationAudit20261016/report.json). 기존 파일은 삭제·수정하지 않았다. 지정된 학기 문서 폴더가 이 PC에 없어 이 저장소에 근거와 안내를 보존한다.
