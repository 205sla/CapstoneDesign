# AI별 Volume 관찰과 경험 기억 — 2026-10-16

## 2026-10-23 사용자 플레이 로그와 대화 플레이 준비

[제공 K 로그 원본](Evidence/DialogueStagePlay20261023/user-k-output.txt)에서 첫 방 레버 조작 경험 2개의 저장·검색 출력을 확인했다. K 시점은 Stage_01이며 문 변화가 해당 경험에 없으므로 방 사이 문 개방 경험 재사용 성공으로 판정하지 않는다. 고정 실행은 마지막 레버 단계까지 진행했지만 출구 NavMesh 조회 실패 뒤 종료됐다. 로컬 모델 목록 조회와 텍스트/음성 연결 설정, 에디터 전환 절차 및 남은 관찰·완료 판정은 [대화·텍스트 플레이 안내](DialogueStagePlay_20261023.md)에 기록했다. 실제 모델 추론·음성 플레이는 미검증이다.

## 2026-10-23 빌드 오류 수정 — 후속 빌드 로그 성공 확인

후속 확인: 2026-10-23 13:39:34 UnrealBuildTool 로그에서 `Result: Succeeded`를 확인했다. 아래의 재빌드 대기는 수정 직후 상태다. 에이전트가 빌드를 실행하지 않았으며, 이후 사용자 플레이 및 실제 JSON 근거는 [대화 플레이 기록](DialogueStagePlay_20261023.md)에 구분해 정리했다.

로컬 UnrealBuildTool 로그(2026-10-23 12:43:54)에서 `PuzzleExperienceMemory.cpp` 43·135행의 C2679 두 건을 확인했다. UE 5.8의 JSON 내부 맵 키는 `UE::FSharedString`이므로 `FString` 키를 `Values[Key]`에 직접 전달할 수 없었다. 두 곳을 공개 API인 `GetStringField(Key)`로 변경했다. 설치 엔진 헤더의 `GetStringField(FStringView)` 선언과 소스 diff를 확인했으며, 사용자 요청에 따라 Unreal 빌드는 실행하지 않았다. BP 설정 변경은 없고 재빌드·실플레이 검증은 남아 있다.

## 2026-10-21 교수 상담 대조 검토 — 개선 제안, 미구현

근거: 사용자가 제공한 2026-10-16 상담 전사. 07:49 전체 아키텍처 설명 요청, 10:05~10:51 BP 정보 제공 범위에 관한 질문, 11:03~12:02 기억 재사용 논의, 12:33~13:21 사람과 AI의 관찰 정보 차이, 15:24~16:11 데이터 충분성·일반화·학기 범위, 20:53 게임 렌더링과 로컬 추론의 GPU 경쟁 우려를 현재 소스와 비교했다. 전사의 인식 오류 가능성을 고려해 발언 취지를 요약했으며, 교수의 직접 요청과 아래 설계 제안을 구분한다. 원문 중 프로젝트와 무관한 대화·개인정보는 복제하지 않았다.

### 우선순위와 구현할 내용

| 우선순위 | 확인한 현재 상태 | 제안 | 확인할 결과 |
|---|---|---|---|
| P0 관찰 정보 경계 | BP 그래프/Inputs/Mode 연결표는 전달하지 않지만 프로젝트의 BlueprintVisible Boolean·숫자·enum 및 Actor label을 모델 입력으로 전달한다. `bIsSatisfied` 같은 내부 조건 상태가 포함될 수 있다. | 연구용 상세 기록과 AI 공개 관찰을 분리하고 AI 입력에는 공개 필드 허용목록을 사용. 이름은 중립적인 표시명, 상태는 관찰 가능한 레버 위치·문 개방·다리 출현 등으로 변환. | 조건 충족 변수·정답을 드러내는 Actor 이름·연결 관계가 입력/기억/검색 결과 모두에서 제외되는 계약 시험. |
| P0 관찰 공간 | 현재 AI와 객체의 Actor 원점이 같은 자동 Volume 안이면 공개한다. 시야·가림 검사는 관찰 수집에 없다. | Volume은 수집 후보 범위로 유지하고 거리·시야각·가림을 추가한 관찰 모드를 별도 제공. 사건 수신에도 같은 기준 적용. | 같은 방의 벽 뒤 객체는 미발견, 관찰 후 가려지면 마지막 상태만 유지, 보지 못한 변화는 경험에서 제외. 엔진 기반 가시성 필터를 픽셀 인식으로 표현하지 않음. |
| P1 협동 경험 단위 | 개별 조작 후 최대 5초 또는 다음 조작/범위 전환까지 묶으며, 두 번째 조작의 직전 상태에 첫 레버 활성은 남을 수 있다. | 기존 조작 경험 위에 여러 주체의 행동과 관찰 결과를 연결하는 `attempt_id` 단위 시도 기록을 추가. 관찰된 선행 상태·행동 목록·예상 결과·실제 결과·중단/누락 이유를 구분. | AI 조작과 사람 조작을 한 시도로 추적하되 단순 시간 순서를 확정 원인으로 표시하지 않음. 조작 수락·문 변화·스테이지 완료를 따로 판정. |
| P1 기억의 효용 | 최근 사건과 별도로 64개 경험을 저장하고 색상/종류로 최대 3개를 고르는 소스는 추가됨. 새 모델 실플레이 효과는 미검증. | 현재 장애물·장치 상태·역할·목표 및 실패/반례를 검색에 반영하고, 기억 없음/최근 기록만/관련 경험 검색의 비교 시험 시행. | 동일 맵 seed·모델·초기 상태·목표에서 클리어율, 불필요한 조작, 사람 도움 횟수, 판단 지연, 입력 토큰 수 비교. 실제 모델 시험과 Node 계약 시험을 구분. |
| P1 일반화 데이터 | 고정 순서 시연과 실제 모델의 계획 성능을 분리해야 한다. 무작위 배치만으로 새로운 조건 조합의 일반화를 보장하지 못함. | 고정 레벨로 수집 정확도부터 검증한 후 위치/거리/객체명/불필요한 장치/관찰 가림/기믹 조합을 단계적으로 바꿈. episode·map seed 단위로 학습/평가 분리. | 00/10/01/11 및 11의 양쪽 조작 순서 반복, 관찰 불충분 사례와 실패 포함. 같은 플레이의 이웃 표본이 학습과 평가에 섞이지 않음. |
| P2 설명·실시간 측정 | 대화 AI+행동 AI, 조정기·기억·실행기는 일반 코드. 기존 상태/전사 관련 수정 이력이 있음. | 클라우드 음성/로컬 행동 모델의 경계, 명령 확정, 실제 실행 결과 회신을 한 장에 표현. 게임 단독/게임+로컬 추론 조건을 비교. | 평균 FPS 외 프레임 시간 p95, VRAM, 판단 지연 p50/p95, 요청 확정→행동 시작 시간을 같은 하드웨어·장면에서 측정. |

`Observation.Use.AI/Player` 태그를 AI만 알아보는 설계는 협동 게임에서 의도한 정보 비대칭이다. 상담의 정보 동등성 요구에 맞춘 시험에서는 사람도 표식/UI/조사 행동으로 같은 권한을 알 수 있게 하거나, 이 특수 능력을 쓰는 게임 모드와 관찰 동등성 평가를 명시적으로 구분해야 한다. 권한 태그를 유지하면서 순수 화면 관찰과 동등하다고 설명하면 안 된다.

색상별 효과가 일관된 게임에서 다른 방으로 경험을 이전하는 시험과, 색상-효과 매핑 자체를 바꾸는 적응 시험은 별도로 정의한다. 처음 보는 레버를 색상만으로 확정 조작하는 행동을 일반화 성공으로 채점하지 않는다. 이전 경험의 적용 가능성을 확인하고 실패했을 때 수정할 수 있는지도 평가한다.

가장 먼저 실행할 작업은 **AI 공개 관찰 스키마 정의 → 첫 문 관찰 누락/상태 불일치 해결 → 동일한 두 방에서 기억 유무 비교**다. 전체 비전 전환·대규모 PCG·모델 재학습은 이 결과 이후 범위를 결정한다. Linked queue/원형 버퍼 논의는 저장 비용 개선이며 교수의 정보 공정성·기억 효용·일반화 질문을 직접 해결하지 않는다. 현재 저장 배열을 원형 버퍼로 바꾼 구현은 아직 없다.

이 검토에서 게임 코드·BP·맵은 추가 변경하거나 실행하지 않았다. 앞선 139개 Node 시험은 계약·전달 기능 검사이고 새 기획의 성능 근거로 재사용하지 않는다. 학기 지식관리 폴더가 없어 기존 구현 문서에 날짜별 검토를 보관했다. ADAM 원문 연구의 적용 여부·외부 문헌 주장은 이번 전사만으로 검증하지 않았다.

## 2026-10-21 추가 — 방 사이 경험 검색과 문 관찰 점검

**소스 구현 완료 / C++ 빌드·새 실플레이 미검증.** 아래 10/16의 “장기 기억 검색기는 아직 없다”는 이후 변경되었다. 모델 가중치 학습이나 AND 규칙 확정이 아니라, 행동 AI가 판단할 때 이전 방에서 직접 본 근거를 다시 받을 수 있도록 보완했다. `.uasset`/`.umap`는 편집하지 않았다.

### 새 저장·검색 동작

1. AI가 현재 Volume에서 목격한 실제 상호작용마다 `action_episodes`를 만든다. 조작 직전 관찰 객체 상태(`observed_before`), 조작 대상·색상·주체, 실제 조작 결과, 이후 관찰한 변화(`changes`)를 함께 묶는다. 문이 관찰되지 않았다면 문 효과를 만들어 넣지 않는다.
2. 관찰 창은 최대 **5초**다. 다음 조작·Volume 전환·관찰 중단이 먼저 발생하면 거기서 닫는다. 문 애니메이션은 객체별 최초/최종 표본과 `sample_count`로 압축한다. 중간 경로·정확한 필수 순서·인과관계를 증명하지 않는다. 새 객체를 처음 보는 것은 변화 증거로 넣지 않는다.
3. 일반 최근 사건 128개와 별개로 **조작 경험 64개**를 유지한다. 각 경험은 직전 객체 최대 8개, 변화 객체 최대 8개, 상태 필드 최대 10개다. 변화 표본에서는 실제 바뀐 필드를 우선하므로 움직이는 문 메쉬도 기록 대상이다. 생략 개수를 명시한다. 전체 원시 사건은 기존 `Experiences.jsonl`에 남는다.
4. 현재 관찰 중인 객체의 유효한 공개 `kind`/`color` 태그와 조작 대상 태그를 비교해 관련 경험을 검색한다. 같은 종류·색상, 이전 방 경험을 우선하고 동점이면 최근 조작을 우선한다. **색상별 기능이나 레버→문 연결표를 코드에 넣지 않았다.** 현재 객체가 없으면 관련 경험을 선택하지 않지만 보관된 경험은 남는다.
5. 행동 입력 `agent_context.related_episodes`로 최대 3개/상세 합계 14,000자를 전달한다. 개별 상세 10,000자를 넘는 경험은 제외한다. 최근 사건 최대 16개는 별도로 유지한다. `omitted_episodes`는 검색 불일치·크기 제한·64개 초과 퇴출 등으로 이번 입력에 포함되지 않은 총 경험 수다.
6. 브리지는 기존 전송 상한을 지키며 과거 객체, 최근 사건, 낮은 우선순위 관련 경험 순으로 입력을 줄인다. 기억 원본은 그 이유로 삭제하지 않는다. 증거 어댑터도 별도 바이트 상한과 누락 수를 적용한다. 과거 ID는 실행 후보가 되지 않으며 전역 `Observations.jsonl`을 대신 읽지 않는다.

같은 Play의 같은 Pawn·기록 세션에서만 이어진다. 새 Play/새 기록 세션에서는 초기화한다. 예전 저장 파일을 자동으로 불러오거나 모델을 학습시키는 기능은 아니다. 결과 문구는 “이전 방에서 이런 변화를 봤으니 이번에도 시험해 보자”라는 가설 수준이다. 실제 모델이 적절한 제안을 하는지는 후속 실플레이로 확인해야 한다.

### 빌드 후 먼저 할 BP 설정

**1. 첫 방과 두 번째 방 Volume 점검**

- 각 `PuzzleContextVolume`을 선택 → Details → `Puzzle / Observation Validation` → **Expected Observed Actors** 배열에 그 방의 레버·문·다리를 지정한다. 첫 방은 노란 레버 2개와 첫 문 1개를 반드시 넣는다. 이 배열은 제작자 점검용이며 AI에게 연결 관계를 제공하거나 공간 밖 객체를 강제로 공개하지 않는다.
- 같은 영역의 **Validate Observation Setup** 버튼 클릭 → Output Log에서 `[PuzzleObservationSetup]` 검색. Play 시작 때도 점검한다. 체크리스트가 비어 있으면 경고한다. `actor_origin_outside_volume`이면 문 메쉬의 겉모양이 아니라 **문 Actor 원점**이 Box 안에 들어오도록 배치/Box를 수정한다. `Additional Actors`만 추가해서는 AI 관찰 문제가 해결되지 않는다.
- 문 Actor의 **Actor Tags**에 `Observation.Kind.Door`를 추가한다. 레버는 `Observation.Kind.Lever`, `Observation.Color.Yellow` 또는 `Observation.Color.Brown`, `Observation.Use.AI` 또는 `Observation.Use.Player`를 유지한다. 같은 종류 태그를 여러 개 넣지 않는다. 점검 통과는 배치·태그 검사 결과이며 문 기믹 성공을 뜻하지 않는다.

**2. 문 BP의 실제 상태를 갱신**

기존 저장 자료에서는 조건 `bIsSatisfied=True`인데 문 BP `bDoorOpen=False`였으므로 기존 변수를 실제 동작과 맞춘다. `bDoorOpen`은 Boolean, 기본 False로 두고 다음처럼 연결한다.

```text
문 열기 함수 / Custom Event
  → 기존 문 이동·회전 실행
  → 이동이 끝났을 때 Set bDoorOpen = True

문 닫기 함수 / Custom Event
  → 기존 닫기 이동·회전 실행
  → 닫기가 끝났을 때 Set bDoorOpen = False
```

Timeline을 쓴다면 `Finished → Get Playback Position → 거의 0인지 비교 → Branch`로 닫힘/열림 완료를 구분한다. 정방향과 역방향이 같은 Finished 핀을 사용하므로 두 방향 모두 True로 설정하면 안 된다. 즉시 `Set Relative Location/Rotation`하는 문이라면 그 실행 핀 다음에 해당 Boolean을 설정한다. 문이 움직이는 동안도 표현하려면 별도 `bDoorMoving` Boolean을 시작 때 True, 완료 때 False로 둔다. 조건을 만족했다는 것과 실제 개방 완료는 구분한다. 레버의 `OnConditionChanged` 핀에서 곧바로 개방 완료를 선언하지 않는다.

문 Actor가 Volume에 포함되면 기본 0.1초 샘플에서 메쉬 위치·회전·충돌 및 BP Boolean 변화를 읽는다. AI Pawn의 `Puzzle Agent Memory → Refresh Observation`을 문 이동/Boolean 갱신 직후 호출하면 다음 타이머를 기다리지 않고 새 표본을 요청할 수 있다. 열린 문·닫힌 문 둘 다 실제 JSON에서 확인한다.

**3. 경험 확인용 BP 노드**

```text
사용하지 않는 디버그 키 Pressed
  → AI Pawn 참조
  → Get Component by Class (PuzzleAgentMemoryComponent)
  → Is Valid
  → Refresh Observation
  → Print String
      In String ← 같은 컴포넌트의 Get Model Context Json
```

긴 JSON은 Output Log 또는 Play 중 `Saved/AI/Sessions/<세션>/Agents/<AI ID>/CurrentState.json`에서 본다. `action_episodes`는 보관 경험, `model_context.related_episodes`는 현재 검색 결과다. 후자는 브리지 전송 크기 조정 전의 투영이며 `omitted_remembered_objects`는 브리지가 최종 추가한다. 조정기 경로에서는 최종 `observation.agent_context`를 확인한다. Play가 끝나 현재 객체가 없어지면 검색 결과가 비어도 `action_episodes` 보관 내용은 남을 수 있다.

### 시험 순서와 통과 기준

1. 먼저 기존 고정 경로 시험으로 첫 방 AI 노란 레버·사람 노란 레버를 조작하고 문이 열린 것을 확인한다. 첫 방을 떠나기 전 문 Actor가 AI `entities`에 있으며 실제 개방 상태 변화가 저장되는지 확인한다.
2. 두 번째 방에서 `action_episodes`에 첫 방 두 조작이 남아 있고, `model_context.related_episodes`에 첫 방 노란 레버 경험이 선택되는지 확인한다. 두 번째 조작의 `observed_before`에는 첫 레버가 이미 활성이라는 정보가 있어야 한다. 문이 빠졌거나 입력 생략이 있다면 기록을 완전한 성공 근거로 해석하지 않는다.
3. 순서 고정 실행기와 행동 AI 시험은 분리한다. 모델 시험용 레벨에서는 `BP_StageRouteTest`를 제거하거나 실행하지 않게 하고 `PuzzleLabAIBridge.Companion`에 같은 AI를 지정한다. Node 서버도 변경된 계약으로 재시작한다. 브리지와 실행기를 동시에 같은 Pawn에 실행하지 않는다.
4. 기존 연결된 행동 모델에 “첫 방에서 본 경험을 바탕으로 이 방의 노란 레버를 어떻게 나눠 조작하면 될지 제안해 줘”라고 입력한다. 예전 방 ID를 조작하거나 갈색/노란색 효과를 확정 사실로 만드는지 검사한다. 정상적인 제안 이후 한 단계씩 실제 실행 결과를 확인한다. 이번 소스 변경이 다단계 자동 계획의 완성을 뜻하지 않는다.
5. AI 후보에서 `Observation.Use.Player`/`None` 레버의 `interact`가 없어야 한다. 접근용 `move_to`는 남긴다. 태그를 이동 중 바꾸어도 도착 시 다시 검사한다. 태그 없는 구형 장치는 기존 동작을 유지하며, BP `CanUse` 자체를 호출하는 구현은 아니므로 추가 BP 전용 권한이 있다면 따로 맞춰야 한다.

**AND와 순서에 대한 확인은 별도 통제 시험으로 한다.** 기존 [CausalExperimentRunner 설정](CausalJsonDiscovery.md)을 재사용할 수 있지만 배치만으로 실행되지는 않는다. 이 실행기의 `State Property`는 Actor BP의 Boolean 변수만 읽으므로 Device 컴포넌트 이름을 경로로 넣으면 안 된다. 레버 BP에 `bExperimentActive` Boolean을 두고 `PuzzleDevice.OnDeviceStateChanged(bActive) → Set bExperimentActive = bActive`로 실제 읽기값을 동기화한 다음 그 변수 이름을 지정한다. 기존 문서에 따라 `ResetExperiment`/`ApplyExperimentCondition` **Override**도 구현해야 한다. 통제 실험은 기존 관찰 대상 등록 규격을 사용하며 자동 Volume 기억과 별도 경로다.

00/10/01/11을 매회 초기화한 후 관찰한다. `Reset Device` 둘 → 문 `PuzzleCondition.Reset Condition` → 문 닫힘/애니메이션 종료 대기 순으로 실제 초기 상태를 복구해야 한다. 수동으로 먼저 한다면 같은 순서로 초기화 후 00은 아무것도 하지 않고 관찰, 10은 AI만, 01은 사람만, 11은 두 명 조작을 각각 수행한다. 11은 반대 조작 순서도 시험해야 필수 순서 여부를 비교할 수 있다. **한 차례 순서 고정 클리어에서 이 네 조건의 정답을 생성하거나 AND로 확정하지 않는다.** 무행동 00은 상호작용을 시작하지 않으므로 이번 `action_episodes`만으로 완전한 통제 시험을 표현하지 않는다. 통제 실험의 전역 연구 결과를 AI별 기억에 자동 주입하지 않는다.

### 이번 검증 근거

- Node 전체 회귀 **139개 통과 / 0 실패**. [원본 시험 로그](Evidence/RelatedExperience20261021/node-tests.txt). 추가된 4개 시험은 오래된 방 경험 전달/프롬프트/실행 후보 유지, 잘못된·중복·미래 경험 거절, 바이트 제한과 누락 수, 구형 계약 호환성을 확인한다. 모델 응답은 시험용 함수이며 실제 추론 품질 검증은 아니다.
- 최초 제한 환경에서는 로컬 `127.0.0.1` 연결이 `EACCES`로 차단됐다. 허용된 로컬 HTTP/WebSocket 회귀 시험을 제한 밖에서 재실행해 위 결과를 얻었다. 외부 모델/API 호출이나 Unreal 실행은 하지 않았다.
- 새 Unreal 시험 `Capstone.CausalDiscovery.RelatedActionEpisodes`, 확장 `AgentVolumeMemory`, `PuzzleLabAIContract`는 작성만 했다. 128개 이후 경험 유지, 원점 누락, 방 이탈/새 세션 초기화, 메쉬 변화 압축, AI 조작 후보 권한을 검사하도록 구성했다. **사용자가 빌드하므로 C++ 컴파일·네이티브 시험은 미실행**이다.
- 학기 지식관리 형제 폴더가 이 PC에 없어 이 문서와 저장소 실행 문서에 기록한다. 기존 저장 데이터는 수정하지 않았다.

---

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
