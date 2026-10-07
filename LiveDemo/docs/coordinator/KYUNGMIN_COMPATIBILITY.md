# 경민 초기 상태 JSON과 조정기 호환 확인 — 2026-10-07

**후속 — 2026-10-08:** 사용자가 연결부에 한해 경민 코드의 최소 수정을 허용했다. 로컬 main을 `7d46381`로 fast-forward하고 실제 맵·초기 JSON·현재 관측·이동/유지/통과를 연결했다. [현재 연결과 검증 결과](KYUNGMIN_CONNECTION.md)를 따른다. 아래는 경민 코드를 바꾸지 않았던 첫 검토 당시의 기록이다.

확인 기준은 GitHub main·kyungmin의 [`7d46381`](https://github.com/205sla/CapstoneDesign/commit/7d46381f7e525a069c7b733f7d4159a93b557daf)이다. 조정기 변경은 로컬 LiveDemo에만 적용했다. 경민의 Source·Content·설정·Exporter는 변경하지 않았다. 로컬 HEAD는 `869708e`이며 두 커밋 사이 LiveDemo 파일은 동일하므로 최신 경민 코드를 `git show`로 읽어 대조했다.

대화 AI와 행동 AI를 분리하고 조정기가 사용자 요청·대화·게임 정보를 묶는 구조는 의도에 맞는다. 다만 경민이 제공하는 **초기 사전 정보**와 우리 임시 계약의 **현재 관측·실행 후보**는 다른 데이터다. 기존 코드는 전자를 읽어 판단 입력에 넣는 경로가 없었다.

## 소스에서 확인한 차이와 대응

| 경민 코드의 실제 출력 | 기존 조정기 요구 | 우리 쪽 대응 |
|---|---|---|
| `schema_version: 2`, `snapshot_type: initial_only` | v1 현재 observation | v2를 그대로 읽고 `decision_input.initial_scene`로 별도 전달. observation으로 가장하지 않음 |
| `puzzles[].entities`, `relations`, XYZ 객체·회전·bounds | 평면 known_objects, 위치 배열, 현재 state | 그래프·원래 ID·좌표를 사전 정보에 보존. 현재 위치·상태로 복사하지 않음 |
| BeginPlay 때 한 번 `Saved/AI/InitialGameState.json`에 저장 | 관측 revision·시각, 실행 전 재관측 | 파일만으로 revision·현재 시각·idle·발판 점유·통과 결과를 만들지 않음 |
| `available_actions`는 행동 이름 문자열 7개 | 대상·인수·guard가 있는 실행 후보 | 초기 행동 목록은 설명용으로 보존. 실행은 현재 observation의 후보로만 제한 |
| 컴포넌트 EntityId, 없으면 Actor.GetName() | 실행 ID는 ASCII 제한 | 사전 정보의 원래 ID·한글을 보존. 현재 실행기의 ID↔Actor 연결은 별도 경계에서 유지 |
| 여러 볼륨이 같은 퍼즐에 객체를 중복 추가할 수 있음 | 대상 ID의 일관성 | 동일 내용은 중복 제거, 같은 ID에 다른 내용이 있으면 거부 |
| 관계의 끝점이 IgnoredActors/볼륨 밖/다른 퍼즐일 수 있음 | 공개 범위에 없는 ID를 모델에 노출하지 않음 | 명시적으로 선택한 퍼즐·player에 없는 끝점 관계를 제외하고 개수만 기록 |

근거: [Exporter 본문](https://github.com/205sla/CapstoneDesign/blob/7d46381f7e525a069c7b733f7d4159a93b557daf/Source/CapstoneDesign/InitialLevelStateExporterSubsystem.cpp), [초기 정보라는 선언](https://github.com/205sla/CapstoneDesign/blob/7d46381f7e525a069c7b733f7d4159a93b557daf/Source/CapstoneDesign/InitialLevelStateExporterSubsystem.h), [ContextComponent](https://github.com/205sla/CapstoneDesign/blob/7d46381f7e525a069c7b733f7d4159a93b557daf/Source/CapstoneDesign/PuzzleContextComponent.h), [ContextVolume](https://github.com/205sla/CapstoneDesign/blob/7d46381f7e525a069c7b733f7d4159a93b557daf/Source/CapstoneDesign/PuzzleContextVolume.cpp).

## 우리 쪽에서 추가한 경로

[initial-scene.mjs](../../src/coordinator/initial-scene.mjs)의 `InitialSceneFileProvider`가 검토한 로컬 파일을 읽고 [contracts.mjs](../../src/coordinator/contracts.mjs)의 v2 검증·퍼즐 선택·ID/관계 검사를 거친다. [runtime.mjs](../../src/coordinator/runtime.mjs)가 선택적으로 주입하며, 조정기는 모델 호출 전 다음 정보를 **하나의 decision_input**에 넣는다.

- `user_request`, `dialogue`, `memory`: 확정 요청과 양쪽 대화.
- `initial_scene.source_sha256`: 선택한 원본 파일의 해시.
- `initial_scene.omitted_relation_count`: 범위 밖 끝점 때문에 제외한 관계 수.
- `initial_scene.snapshot`: 선택한 초기 퍼즐 그래프. 원본 시각·초기 전용 표시·v2 버전 유지.
- `observation`, `current_execution`, `recent_results`: 기존의 현재 관측과 실제 실행 정보.

기존 모의·음성·출력 모드에서는 설정하지 않으면 이 선택 필드가 생기지 않는다. 이 필드를 사용할 HTTP 모델 소비자는 갱신된 [decision_input 스키마](contracts/decision_input.schema.json)를 먼저 적용해야 한다. v1 선택 필드 확장이며 관측·판단 응답·실행 명령의 기존 의미와 필수 필드는 바꾸지 않았다. 임의 필드는 계속 거부한다.

## 연결 설정

Unreal을 실행해 생성된 실제 JSON의 공개 범위와 사용할 퍼즐 ID를 먼저 확인한다. 예시의 `DefaultPuzzle`은 소스 기본값이지 실제 맵에서 확인한 퍼즐 ID가 아니다. 아래는 LiveDemo에서 실행하는 PowerShell 설정이다. API 주소는 기존에 확인한 `ACTION_MODEL_URL`을 사용한다.

```powershell
$env:COORDINATOR_MODE = 'unreal'
$env:COORD_INITIAL_SCENE_PATH = (Resolve-Path '..\Saved\AI\InitialGameState.json').Path
$env:COORD_INITIAL_SCENE_SHA256 = (Get-FileHash -LiteralPath $env:COORD_INITIAL_SCENE_PATH -Algorithm SHA256).Hash
$env:COORD_INITIAL_SCENE_PUZZLE_IDS = '["DefaultPuzzle"]'
npm start
```

초기 파일은 읽기 전용으로 사용한다. PIE 재실행이 같은 경로를 덮어쓰면 해시 불일치로 멈추므로, 새 초기 정보를 검토한 뒤 설정을 갱신하고 relay를 재시작한다. 해시는 검토한 파일을 고정할 뿐 **현재 플레이 인스턴스의 실시간 관측이라는 증거는 아니다**. 초기 파일의 `map`과 실시간 관측의 `map_id`는 정확히 같아야 한다. PIE 접두어나 이름을 임의로 제거·추정하지 않는다.

원본 최대 크기는 1 MiB이며, 퍼즐을 선택한 후 전체 판단 입력에도 기존 `COORD_MAX_INPUT_BYTES` 한도를 적용한다. 큰 파일은 자동으로 의미를 잘라내지 않는다. 퍼즐 선택 범위를 줄이거나 근거를 확인해 기존 입력 한도를 조정한다. 실제 파일이 없거나 형식·해시·맵·ID가 잘못되면 모델 호출 전에 오류로 멈춘다.

## 아직 초기 파일로 해결할 수 없는 부분

경민 Exporter의 `hold_switch`는 이름만 제공한다. 우리 임시 `hold_plate`에는 `until=player_passed`와 `exit_id`라는 구체 조건이 있다. **둘을 자동 별칭으로 처리하지 않는다.** `follow_player`, `hold_position`, `interact`, `cancel_action`도 현재 실행기의 대상·인수·완료·취소 지원이 확인되지 않아 실행 허용 목록에 추가하지 않았다. 조정기의 기존 취소 API는 그대로 사용한다.

볼륨에 포함된 초기 액터가 현재 AI 시야에 보인다는 뜻은 아니다. 현재 발판 점유·문 상태·플레이어 통과·실행 idle은 이 Exporter에 없으며, 실제 실행 후보와 guard도 생성하지 않는다. 우리 Unreal 어댑터의 `BuildGameObservation`과 실행 연결은 별도로 필요하다. 초기 파일만 주어졌을 때 실행을 강행하도록 검사를 낮추지 않았다. 기존 enum 매핑 예시 역시 실제 Blueprint의 동작을 검증한 결과로 취급하지 않는다.

경민 코드 수정 없이 현재 제공 범위의 JSON을 전달하는 연결부는 마련했다. 실제 게임 연결 완료 판정에는 **생성된 실제 JSON**, 현재 관측·실행 이벤트, 준영 모델/API를 연결한 왕복 시험이 더 필요하다. 이번에는 경민 에셋 다운로드·PIE 실행·Unreal 빌드·실제 모델 호출을 수행하지 않았다.

## 검증

[v2 시험 fixture](../../test/fixtures/kyungmin-initial-scene.v2.json)는 위 Exporter 소스 구조로 작성한 합성 예제이며 실제 맵 실행 산출물이 아니다. [새 시험](../../test/coordinator-initial-scene.test.mjs)은 파일 읽기·범위 제외·중복 ID·잘못된 형식·해시 변경·취소·실행 guard와 실제 로컬 HTTP 송수신을 검증한다. 게임 상태·실행과 행동 모델은 모의다. 전체 결과와 보존 위치는 [검증 기록](TEST_RESULTS.md)의 10/7 후속 절을 따른다.
