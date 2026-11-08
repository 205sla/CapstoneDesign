# 규칙 발견 데이터 파일럿

2026-11-05 학습 후속. 검수한 자료로 Qwen3-1.7B BF16 LoRA3에폭 학습과 전후28개 고정 입력 비교를 완료했다. 평가 계약/행동 통과는0/8→0/8, 전체 길이 초과5/28→24/28로 개선을 확인하지 못했다. [조건·실패·평가 한계와 원본](RULE_TRAINING_20261105.md). 아래 검수·수집 기록의 미학습 표기는 해당 단계 당시 상태다.

2026-11-05 사용자가 시뮬레이션 데이터와 Unreal 실행 데이터를 함께 사용하는 방향을 확정했다.

## 현재 구현 범위

`rule-discovery.mjs`와 `rule-discovery-cli.mjs`에 R1/R2/R3 논리 생성, 공개 관측 기반 수집 정책, 복수 정답과 증거 기반 후보 규칙 라벨, 공통 trace 검사를 구현했다. 런타임 행동 AI와 별도로 실행하는 오프라인 수집 도구다.

R1은 두 일대일 연결, R2는 단일 연결과 무효 장치, R3은 두 입력 AND와 무효 출력을 가진다. 모두 입력 2개·출력 2개이며 8개 내부 규칙과 입력 조합 4개를 사용한다. 입력은 false/false에서 시작한다. 논리 exit는 열린 목표 출력으로의 추상 전이이며 실제 캐릭터 도달을 뜻하지 않는다.

생성기는 seed로 규칙을 선택한다. `RuleDiscoveryCollectCommandlet`이 manifest를 읽어 독립 게임 월드에 작은 방과 장치·충돌 문·출구 트리거를 구성한다. 헤드리스 수집용이며 저장된 플레이용 .umap은 생성하지 않는다. 20개 seed는 같은 작은 규칙 문법의 인스턴스이며 색·ID·배치 변형은 후속이다.

## 실행

LiveDemo 디렉터리에서 기존에 없는 출력 디렉터리를 지정한다. 상위 Training 폴더가 있어야 한다.

```powershell
node training-prep/rule-discovery-cli.mjs pilot ../Training/rule-discovery-new-run
node training-prep/rule-discovery-cli.mjs check ../Training/rule-discovery-new-run/trace-0.json
node training-prep/collect-rule-unreal.mjs ../Training/rule-unreal-new-run --count=20 --seed=1000
node --test test/rule-discovery.test.mjs
npm run test:interface
```

출력은 원시 trace JSON, candidates.jsonl, report.json이다. 기존 출력 디렉터리를 재사용하면 실패한다. 실패한 실행의 부분 결과도 보존한다.

Unreal 수집에는 새 commandlet이 포함된 Development Editor 빌드가 필요하다. 기본 UE_5.8 경로는 `--editor=절대경로/UnrealEditor-Cmd.exe`로 변경할 수 있다. API 키와 모델 서버는 필요하지 않다. 원시 명령/응답은 operations.json, 엔진 로그는 unreal.log에 보관한다. 컴파일된 모듈·수집 코드·정책 해시도 capture에 기록한다.

양쪽 trace를 다시 검증하고 합치는 PowerShell 예시다.

```powershell
$simTraces = Get-ChildItem '../Training/rule-discovery-new-run/trace-*.json' | ForEach-Object FullName
$engineTraces = Get-ChildItem '../Training/rule-unreal-new-run/unreal-*.json' | ForEach-Object FullName
node training-prep/rule-discovery-cli.mjs combine ../Training/rule-mixed-new-run @simTraces @engineTraces
```

## 라벨과 데이터 경계

수집 정책은 네 입력 조건을 모두 비교한 후 목표를 연다. 최소 실험 수를 최적화하는 정책은 아니다. 실제 규칙이나 seed를 전달받지 않으며, 공개 관측과 일치하는 후보 규칙을 유지한다. 같은 최단 거리의 미관측 조건으로 향하는 첫 조작들은 복수 정답이다. 후보 규칙 라벨은 공개 증거에 일치하는 모든 후보를 포함하고, 유일해지더라도 사전에 정한 문법 안에서의 식별로 한정한다.

출력 변화가 없으면 unchanged_in_window로 기록한다. 조작한 레버 자체의 변화와 출력 효과를 구분한다. 현재 시뮬레이터는 결정론적 즉시 전이·완전 관측이다. 시간 규칙, 누락 관측, 외부 개입과 실패 복구는 후속이다.

각 입력에는 결정 이전 history만 포함한다. target과 outcome은 입력 밖에 저장한다. 원시 후보는 review.pending, split.pilot이다. 같은 규칙 계열은 같은 group_id로 묶는다. 아래 검수 단계에서 별도 승인본과 실제 Inquiry 모델 입력 변환본을 생성한다.

## Unreal 연결 상태

`import OUTPUT_DIRECTORY ENGINE_TRACE.json ...`은 공통 형식의 Unreal trace를 검사하는 입구다. engine_version/project_revision/raw_log 출처, 고유 operation_id, 시작·적용·관측 시각, 관측 연속성, 상태 전이와 수집 정책 일치를 요구한다. 이 메타데이터 검사는 실제 엔진 실행의 진위를 인증하지 않는다. 실패·취소·불완전 에피소드는 오류 이유를 남기고 자동 학습 후보에서 제외한다. 원본 파일은 보존한다.

`collect-rule-unreal.mjs`가 실제 관측만 label 함수에 전달해 다음 행동을 고르고 엔진에 요청한다. 엔진은 기존 PuzzleDeviceComponent.Interact를 근거리에서 호출하고 collision 상태로 문 개방을 읽는다. 캐릭터는 고정 경유점을 따라 실제 캡슐 sweep으로 이동하며 출구 overlap으로 완료를 판정한다. 매 실행 시작 시 닫힌 문을 향해 이동하는 부정 대조가 실제로 막히는지 검사한다.

관측 범위는 이 작은 방 전체로 고정하고 두 입력·두 출력 슬롯의 상태만 정책에 투영한다. 기존 제품의 Volume 전환·NavMesh·AI 이동 실행기·음성·행동 모델까지 검증한 결과는 아니다. 고정 시간 간격으로 월드를 빠르게 tick하며 기록 시각은 단조 wall-clock ms이므로 시간 퍼즐 학습 자료로 사용하지 않는다. 기존 협동 맵은 다른 문법이므로 그대로 importer에 넣을 수 없다.

다양한 실험 이력·외형·초기 상태 확장, 실패/취소/관측 불가 학습 자료 구성과 모델 학습·독립 성능 평가는 후속이다.

## 검수와 학습 입력 변환 — 2026-11-05

`review-rule-dataset.mjs`로 원시 trace에서 후보372개를 다시 생성해 저장 후보와 정확히 대조했다. 수집기와 분리된 명시적 진리표로 모든 고유 입력50개의 후보 관계를 검사하고, Codex가 목표와 행동의 타당성을 검토했다. 사람 검수는 수행하지 않았으며 승인 메타데이터에 agent_review_with_deterministic_checks를 기록했다.

검수에서 목표 문이 열린 상태에도 조건 전수 비교를 계속하는 고유 입력16개를 발견해 제외했다. 원래 목표인 출구 도달을 그대로 기준으로 삼았다. 남은 사례 중 규칙 계열 간 동일 입력6개를 분할 누출 방지를 위해 격리했다. 중복 출처는 하나의 사례 metadata.sources/source_ids에 함께 보존한다. 총28개를 승인했다.

이번 구현 선택으로 R1 전체를 train, R2 전체를 validation, R3 전체를 eval에 배정했다. 결과는8/12/8개다. 같은 에피소드·계열의 색/배치 변형을 서로 다른 split으로 배정하지 않는다. 이는 규칙 계열 전이 진단용 분리이며, 작은 수량 때문에 일반적 학습 효과를 판정할 평가셋으로 보기 어렵다. 특히 첫 실험과 초반 모호한 사례 일부가 계열 간 중복으로 빠져 있어 추론 절차 전체를 학습시키는 자료는 더 필요하다.

실제 `planningContext`로 객체·과거 실험·행동 후보를 조립하고 `ExplorationReasoner.plan`을 네트워크 호출 없는 mock transport로 실행해 실제 system/user 메시지와 JSON schema 요청을 캡처했다. 생성 completion을 같은 어댑터로 재생해 후보·증거 ID·출력 계약을 확인했다. 한국어 짧은 가설에는 공개 증거와 일치하는 후보 관계를 담고, 실행 결과로 확인할 내용은 기대 변화로 표현한다. 원시 slot 상태를 정규화한 fixture 입력이며 제품의 Volume 전환·실시간 입력 캡처 결과와 구별한다. 일반 단일 행동 ChatActionModel 형식과도 구별되는 `session_experiment` 계약이다.

사용 가능한 로컬 학습기 `Training/train.py`가 사용하는 Qwen3-1.7B를 기준으로 기존 `prepare-sft.py`를 재사용했다. 모델 선택은 이번 입력 호환성 점검 기준이다. 데이터 최대 길이는2908토큰이며4096 제한에서 잘림 없이 통과했다. 실제 train.py의 encode_sample 함수로28개 모두 assistant completion에만 loss가 적용되는지 검사했다.

결과 경로

- `Training/rule-reviewed-20261105-v2` — train/validation/eval 메시지 JSONL, 원시 파일 해시·제외 이유가 있는 review-report.json, 실제 요청/응답 adapter-replays.jsonl.
- `Training/rule-sft-20261105` — 기존 학습기가 읽는 sft-train.jsonl(8), sft-validation.jsonl(12), sft-eval.jsonl(8), token-report.json, encoder-validation.json.

저장소 루트에서 재현하며 출력 폴더는 새 이름을 사용한다.

```powershell
node LiveDemo/training-prep/review-rule-dataset.mjs Training/rule-mixed-pilot-20261105 Training/rule-reviewed-new
& Training/.venv/Scripts/python.exe LiveDemo/training-prep/prepare-sft.py --dataset Training/rule-reviewed-new --tokenizer Training/models/Qwen3-1.7B --output Training/rule-sft-new --max-length 4096
```

이 파일럿은 학습 실행 형식을 점검할 수 있는 크기이며 성능 향상을 보장하지 않는다. 학습은 아직 실행하지 않았다. 추후 기존 학습기로 실행할 때 data-dir에 변환 폴더를 지정하고 kind-weight는 기본1을 사용한다. 기존 kind-weight 특수 경로는 action/ask 전용이며 experiment 출력에 적용하지 않는다.

검수/변환·기존 탐색 관련 회귀34/34와 인터페이스31/31 통과. 최초 localhost 검사와 임시 파일 검사는 샌드박스 제한으로 실패했으며 허용된 실행 환경에서 재통과했다.

## 직접 검증 기록

- 신규 검사 6/6, 기존 인터페이스 검사 31/31, Development Editor 빌드 통과.
- 개발 파일럿 seed 1000~1019, 각 두 수집 순서에서 40개 시뮬레이션 에피소드와 186개 결정 후보 생성. 입력 중복 제거 시 50개다.
- 별도 검사 seed 27183/61057/9031/2147483647 × 세 계열 × 두 순서, 24회 trace 유효성·완료 검사 통과. 같은 작은 문법의 재현 검증이다.
- 처음 오류 주입 검사에서 앞뒤 관측 객체 공유로 인해 예상한 continuity보다 앞선 revision 검사에서 실패했다. 원시 trace의 전후 관측을 독립 복제하도록 수정하고 재검사했다.
- 시뮬레이션 파일럿은 `Training/rule-discovery-pilot-20261105-v2`에 보존했다.
- 최종 Unreal 파일럿 `Training/rule-unreal-pilot-20261105-02`는 20 인스턴스 × 2순서 = 40/40, 결정 186건, 닫힌 문 부정 대조 통과, 정상 종료 코드 0이다. 모든 결정의 엔진 상태가 시뮬레이터와 일치했다.
- 수정 전 기대를 고정한 별도 seed 42420~42422의 3계열 × 2순서 = 6/6, 결정 28건과 닫힌 문 대조 통과. 결과는 `Training/rule-unreal-independent-20261105`에 보존하고 혼합 후보 묶음에는 포함하지 않았다. 새 규칙 계열 일반화 평가는 아니다.
- 혼합 파일럿 `Training/rule-mixed-pilot-20261105`는 시뮬레이션40 + Unreal40 = 80 에피소드, 후보372건, 고유 입력50개다. 같은 조건의 두 실행원 출처를 보존한 자료이며 독립 추론 상황372개를 뜻하지 않는다. 검수·학습·성능 향상 측정은 아직 수행하지 않았다.
- 최초 빌드의 Json 링크 의존성 누락을 수정했다. 최초 엔진 실행은 CreateWorld 뒤 중복 초기화로 실패해 초기화 경로를 수정했다. 다음6회는 출구 도달 위치에서도 overlap이 false여서 실패했다. InitializeActorsForPlay와 NotifyBeginPlay를 적용해 actor 수명을 정상화한 뒤 개발6/6을 통과했다. 최초20 인스턴스 수집은 Windows 파일 교체 경합2건으로38/40이었다. 같은 명령 ID의 게시 재시도를 추가한 최종 수집은40/40이다. 실패 디렉터리 dev-02/dev-03 및 첫 pilot을 삭제하지 않았다.
- 지정된 형제 학기 문서 경로가 존재하지 않아 해당 진행기록·대장 연결은 미완료다. 이 문서는 저장소 내 구현 기록이다.
