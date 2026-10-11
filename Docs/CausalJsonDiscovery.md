# 개입 기반 퍼즐 관계 JSON 추출

## 2026-10-09 — v2 변경 (아래 v1 예시보다 우선)

이번 범위는 관찰 잡음 제거, 시작 조건 보존, 조건별 집계, 대조 관찰이다. AND/순서 추론, 자동 Reset, LLM 연결, 인과 효과 추정은 구현하지 않는다. 기존 BP 호출 핀과 InitialGameState.json은 유지한다. 사용자 BP/맵을 수정하지 않는다.

새 InterventionLog.json과 CausalGraph.json의 schema_version은 2다. 이전 v1 파일을 읽어서 합치지 않는다. PIE마다 메모리 집계는 새로 시작하고 첫 관찰 완료 시 두 파일을 덮어쓴다. 필요한 이전 결과는 재실험 전에 별도 보관한다. 여러 PIE/네트워크 월드의 파일 동시 기록은 아직 미지원이다.

### 관찰 필터

- Pawn, Controller(플레이어/AI), PlayerCameraManager, PuzzleContextVolume 자체를 제외한다.
- 위치 차이 > 5cm, quaternion 회전 각거리 > 2도, 실수 Property 차이 > 0.01을 적용한다. bool/enum/integer/name/string은 값이 다르면 변화다.
- 시작 시 Actor 집합을 고정해 범위 밖으로 이동한 객체도 종료 시 관찰한다. Actor가 파괴되면 해당 기록은 집계에서 제외한다. 생성/삭제 관계는 미지원이다.
- 시작/종료 두 시점만 관찰한다. 중간 변화 후 원상 복귀는 검출하지 못한다.
- Volume IgnoredActors/AdditionalActors/IgnoreCausalDiscovery 태그를 존중한다. 겹치는 Volume은 경로 순 첫 범위를 선택하고 scope_id를 저장한다. EntityId가 중복되면 관찰을 거절한다.

### 조건별 JSON과 집계

원시 기록에 `trial_type`(intervention/control), `context_id`, `before_state`, `observation_window_seconds`, `elapsed_game_seconds`, `valid_for_aggregation`, `invalid_reasons`를 추가한다. before_state는 Actor별 name/class/state이며 값은 문자열이다.

context_id는 scope/puzzle/source/action/관찰시간과 정렬된 전체 관찰 시작 상태의 정확한 일치 기준이다. 시작 숫자나 좌표가 조금 달라도 다른 조건으로 분리될 수 있다. 변화 임계값은 diff에만 적용한다. 숨은 Timer/Timeline 상태까지 같은 실험임을 보장하지 않는다.

그래프의 `contexts[context_id].before_state`에서 다른 발판의 시작 상태를 읽는다. 이는 관측 조건이며 필수 원인으로 판정한 것은 아니다. 간선에는 같은 context_id와 근거 실험 ID를 기록한다.

- `evidence.intervention_ids`: 동일 조건의 모든 유효 개입 (후보 발견 전 무변화 실험 포함)
- `evidence.observed_change_ids`: 그중 해당 전이가 발생한 실험
- `evidence.control_ids`, `control_change_ids`: 같은 조건의 대조 실험과 해당 변화
- `observed_change_rate = observed_changes / interventions`: 경험적 변화 재현율
- `control_change_rate`: 일치하는 대조군의 변화율. 대조 기록이 없으면 0이 아니라 null

v1의 confidence 필드와 probable 승격은 제거한다. **v2는 항상 candidate**이며 재현율을 인과 확률로 해석하지 않는다. 대조 관찰만으로 간선을 만들거나 인과 효과를 확정하지 않는다.

예: exp-0001 대조 무변화, exp-0002 개입 무변화, exp-0003 개입 문 열림이 같은 조건이면 분모=2, 분자=1, observed_change_rate=0.5, control_change_rate=0.0이다. observed_change_ids에는 exp-0003, intervention_ids에는 exp-0002/0003이 들어간다.

관찰 중 다른 Begin 호출은 거절하면서 현재 실험을 overlapping_intervention으로 표시한다. 게임 로직은 계속될 수 있으므로 해당 실험의 관측은 보존하되 집계에서 제외한다. 너무 이른 Complete 호출도 제외한다.

### 대조 관찰 BP 사용법

테스트용 키/이벤트에서 `Begin Control Observation`을 호출한다.

```text
Target = Get World Subsystem: CausalDiscoverySubsystem
Source Actor = 비교할 발판
Compared Action Name = Enter
Observation Window Seconds = 1.0
```

이후 Enter/AddUnique/UpdatePressedState를 실행하지 말고 관찰 시간 동안 상호작용 없이 기다린다. 대조 시작 함수는 게임 행동을 실행하지 않는다. 통지된 중복 행동은 제외하지만 통지되지 않은 행동은 검출하지 못하므로 수동으로 실험을 통제해야 한다.

기존 발판 연결은 `Cast 성공 -> Begin Intervention(Self, Enter, 1.0) -> Add Unique -> UpdatePressedState`로 유지한다. 첫 발판을 밟고 관찰 시간이 끝난 뒤 두 번째 발판을 밟는다.

### 재검증과 한계

에디터 재시작 후 v2 JSON의 필터 결과, before_state, context_id와 evidence ID를 확인한다. 같은 PIE에서 동일 초기 상태로 수동 복원 후 대조/개입을 비교한다. PIE 재시작 간 기록 병합은 아직 없다. 자동화 테스트는 독립 C++ 테스트 월드에서 수행하며 사용자 Saved/AI를 덮어쓰지 않는다. 실제 LV_Kyungmin BP 재플레이 검증과 구분한다. 형제 학기 지식관리 폴더가 이 PC에 없어 이번 결과는 이 실행 문서에 기록한다.

### 직접 검증 — 2026-10-09 (한국 시간)

- Unreal 5.8 Editor/Game Win64 Development 빌드 성공. 최초 Editor 링크는 실행 중 에디터의 DLL 잠금으로 실패했고, 종료 후 재빌드에 성공했다.
- `Capstone.CausalDiscovery.JsonEvidence` 자동화 시나리오 1개 성공. 별도 Game 타입 테스트 월드에서 필터/임계값, 1/2 재현율, 대조군 분리, 조건/관찰시간 분리, 근거 ID, 중복 개입/조기 종료 제외, Volume 이탈 Actor 추적, JSON 역직렬화를 검사했다.
- 테스트는 관찰 시간 충족을 내부 테스트 시각으로 모사한다. 실제 BP Overlap이나 1초 타이머 대기의 종단 검증은 아니며 사용자 재플레이가 남아 있다.
- `Saved/CausalJsonTests20261009/index.json`, `Saved/Logs/CausalJsonTests20261009.log`에 임시 결과가 있다. 중복 개입 경고 1개는 거절 동작을 의도적으로 시험한 결과다.
- 사용자 기존 Saved/AI 두 JSON과 BP 에셋은 수정하지 않았다. `InitialGameState.json` 및 조정기 계약도 변경하지 않았다.

---

아래는 2026-10-08 v1 계약과 최초 연결 기록이다. 현재 스키마·집계·필터는 위 v2 설명을 따른다.

## 목표와 범위

이 구현의 목표는 Blueprint에 이미 작성된 게임 로직을 재구성하는 것이 아니라, 실행 중 상호작용 전후의 월드 상태 차이를 관찰하여 관계 후보를 JSON으로 남기는 것이다.

- 개발자는 버튼·발판 등 기존 Blueprint의 상호작용 직전에 **소스 Actor와 행동 이름만** 알린다.
- 대상 Actor, 변경 Property, 소스와 대상의 관계는 지정하지 않는다.
- `PuzzleContextVolume`은 관계 목록이 아니라 관찰할 실험 공간의 경계로 사용한다.
- 한 번의 전후 차이는 인과관계의 증명이 아니므로 출력은 `causes_state_change_candidate`로 표기한다.
- 대조 실험과 상태 초기화가 추가되기 전에는 `confirmed`를 출력하지 않는다.

현재 C++ 구현은 `InitialGameState.json`의 기존 계약을 변경하지 않는다. 실행 중 결과는 별도 파일로 저장한다.

```text
Saved/AI/InitialGameState.json   기존 시작 상태
Saved/AI/InterventionLog.json   개별 개입과 관찰된 모든 변화
Saved/AI/CausalGraph.json       반복 관찰을 집계한 관계 후보
```

## Blueprint 연결

상호작용이 실제 상태를 바꾸기 **직전**에 다음 호출을 한 번 추가한다.

```text
Get World Subsystem (CausalDiscoverySubsystem)
  -> Begin Intervention
       Source Actor = Self
       Action Name = Activate
       Observation Window Seconds = 0.75
  -> 기존 Blueprint 상호작용 로직
```

발판은 실제 겹침이 시작되는 시점에 `Enter`, 끝나는 시점에 `Leave`를 사용할 수 있다. 동일 시간에 다른 개입이 이미 진행 중이면 `BeginIntervention`은 `false`를 반환하며 기존 개입을 덮어쓰지 않는다.

필수 조건:

1. 소스 Actor가 `PuzzleContextVolume` 안에 있어야 한다.
2. 효과를 관찰할 Actor도 같은 Volume 안에 있어야 한다.
3. Volume의 `IgnoredActors`에 들어 있거나 `IgnoreCausalDiscovery` 태그가 붙은 Actor는 제외된다.
4. `Relations`, 대상 문, 변경 Property를 BP에서 입력하지 않는다.

관찰 범위는 같은 Volume 안의 모든 비-Pawn Actor다. Actor 및 PrimitiveComponent의 위치·회전·가시성·Collision과 Blueprint에 노출된 bool/number/enum/name/string Property를 기록한다. 특정 Button 또는 Door 클래스를 하드코딩하지 않는다.

## 출력 예시

`InterventionLog.json`은 추론 전 원시 근거다.

```json
{
  "schema_version": 1,
  "record_type": "intervention_observations",
  "interventions": [
    {
      "id": "exp-0001",
      "puzzle_id": "two_plate_door",
      "source_id": "button_01",
      "source_name": "BP_Button_2",
      "action": "Activate",
      "changes": [
        {
          "target_id": "door_01",
          "target_name": "BP_Door_1",
          "property": "property.bDoorOpen",
          "before": "False",
          "after": "True"
        }
      ]
    }
  ]
}
```

`CausalGraph.json`은 같은 전이를 집계한다.

```json
{
  "schema_version": 1,
  "representation": "bounded_puzzle_causal_candidates",
  "discovery_method": "lightweight_intervention_based_state_diff",
  "edges": [
    {
      "source_id": "button_01",
      "action": "Activate",
      "target_id": "door_01",
      "relation": "causes_state_change_candidate",
      "effect": {
        "property": "property.bDoorOpen",
        "before": "False",
        "after": "True"
      },
      "status": "candidate",
      "confidence": 0.6666666667,
      "evidence": {
        "interventions": 1,
        "observed_changes": 1,
        "method": "pre_post_state_diff"
      }
    }
  ]
}
```

신뢰도는 한 번의 성공을 확정으로 과장하지 않도록 Laplace smoothing을 사용한다.

```text
confidence = (observed_changes + 1) / (interventions + 2)
```

동일한 초기 전이에서 5회 이상 관찰되고 신뢰도가 0.75 이상이면 `probable`이 된다. 현재 구현은 자연 변화가 없는 대조군을 아직 측정하지 않으므로 `confirmed` 상태는 사용하지 않는다.

## 첫 검증 절차

1. `LV_Kyungmin`에서 단일 소스와 단일 결과를 고른다. 첫 검증은 버튼 또는 발판 하나와 문 하나가 적절하다.
2. 두 Actor가 같은 `PuzzleContextVolume` 안에 있는지 확인한다.
3. 기존 수동 `Relations` 값은 이 검증의 근거로 사용하지 않는다.
4. 소스 BP의 기존 상태 변경 직전에 `BeginIntervention(Self, Activate, 0.75)`를 호출한다.
5. PIE에서 상호작용하고 `Saved/AI/InterventionLog.json`을 확인한다.
6. 소스 자신 이외의 변화가 `CausalGraph.json` 간선으로 생성됐는지 확인한다.
7. 레벨 또는 퍼즐을 같은 초기 상태로 되돌린 뒤 동일 실험을 반복한다.

첫 성공 기준은 다음과 같다.

```text
관계 미지정
-> 소스 행동 시작만 통지
-> 다른 Actor의 상태 변화 자동 발견
-> 원시 근거와 집계 후보를 JSON으로 저장
```

## 다음 C++ 작업

현재 MVP 다음 순서는 아래로 고정한다.

1. 초기 상태 복원 또는 레벨 재시작을 포함한 반복 실험 자동화
2. 아무 행동도 하지 않는 대조 관찰 추가
3. 개입군과 대조군 차이로 `estimated_causal_effect` 계산
4. 단일 후보가 안정화된 뒤 AND 및 순서 관계 지원
5. 최종 인과 JSON을 행동 AI의 목표 역추적 입력으로 연결

LLM의 가설 생성과 NPC의 자율 실험 선택은 JSON 관찰·집계가 실제 BP에서 검증된 후 진행한다.
