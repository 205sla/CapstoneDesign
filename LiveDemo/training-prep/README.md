# 로컬 행동 모델 학습 준비 — 2026-10-29

## 폴더와 통합 명령

이 폴더는 기존 단일 행동 v1의 학습 준비 전용이다. Inquiry 가설·실험 추론용 학습 데이터 준비까지 완성된 것은 아니다. 실제 학습 데이터·가중치는 기존 루트 `Training/`에 유지한다.

- `cli.mjs`: prepare / generate / collect / review / build 다섯 명령.
- `dataset.mjs`, `scenarios.mjs`: 데이터 검증과 합성 시나리오 생성.
- `prepare-sft.py`: 로컬 토크나이저 검사·기존 학습기 입력 변환.
- `test.mjs`: 학습 준비 검사. 기존 `npm test`에도 포함된다.
- `evidence.zip`: 기존 생성 명세·교사 결과·토큰 보고서 원문 3개.

LiveDemo에서 `node training-prep/cli.mjs --help`로 사용법을 확인한다. 아래 날짜별 결과는 당시 실행 기록이다.

## 확정 방향과 현재 범위

사용자는 이 PC에서 게임용 결정 데이터를 수집하고 파인튜닝한 뒤 작은 모델로 증류하기로 했다. GPU 직접 조회: RTX 4080 SUPER, VRAM 16,376 MiB. 학습 후보는 QLoRA이며 모델 크기·토큰 길이·배치는 실제 메모리 시험 뒤 정한다. RAM과 학습 런타임은 아직 확인하지 않았다. 게임 런타임은 v1 유지, v2 전환 없음.

이 작업 폴더에는 Saved 실행 로그가 없다. 기존 25개 voice-model 사례를 실제 ChatActionModel 프롬프트 생성 경로로 통과시켜 49개 단계별 입력을 추출했다. admission 후 selection은 실제 승인 결과와 무관하게 따로 추출한 조건부 평가 입력이다. 모델 호출·엔진 실행·정답 생성 결과가 아니다. 일부 사례는 프롬프트 few-shot에도 반영돼 있으므로 **회귀 평가 전용**이다. 새로운 맵/배치/에피소드 평가셋은 추가 구축해야 한다.

## 실행

LiveDemo 디렉터리에서 실행한다. Node 기본 모듈만 사용하며 새 패키지 설치는 없다. 출력은 기존 파일/릴리스를 덮어쓰지 않는다. Training은 기존 Git 제외 경로다.

```powershell
node scripts/test-voice-model.mjs --export-inputs=../Training/action-v1/evaluation.jsonl --profile=reliable_lab --repeat=1 --output=../Training/action-v1/export-report.json
node training-prep/cli.mjs collect --input=../Training/action-v1/evaluation.jsonl --output=../Training/action-v1/local-decisions.jsonl --model=실제로_로드한_모델_ID
node training-prep/cli.mjs build --input=../Training/action-v1/reviewed-candidates.jsonl --eval=../Training/action-v1/evaluation.jsonl --output=../Training/action-v1/release-001
```

첫 명령은 오프라인이다. 두 번째는 localhost 모델만 호출하며 게임 명령/Live API는 실행하지 않는다. 통신 오류는 해당 건까지 저장하고 중단하며, 잘못된 모델 JSON/후보/목표 등 결정 오류는 실패 사례로 저장하고 계속한다(실패가 있으면 종료 코드 1). completion은 실제 모델 JSON 응답을 파싱 후 직렬화한 값이며 내부 추론 텍스트는 저장하지 않는다. 원본 입력·프롬프트·출력·결정·지연·제공된 사용량을 보존한다. 모델 ID는 실행 중인 서버에서 확인해야 한다.

세 번째 명령은 **별도로 검수한 후보 파일**이 필요하다. 기존 평가 파일을 train으로 바꾸면 거부한다. 검수는 `review: {status: "approved", reviewer: "검수자", evidence: "의도·관측 대조 및 필요한 실행 근거"}`로 기록한다. 단순 HTTP 성공/엔진 실행 성공을 의도 정답으로 승인하지 않는다. ask의 질문 내용, 원하는 장치 상태, 권한과 공개 범위도 검수한다. 예제 문구를 실제 검수 근거로 복사하지 않는다.

각 행은 format_version/contract_version=1, 고유 id, group_id, scenario_id, split(train/validation/eval), input(전체 v1 결정 입력), model_options, request(실제 HTTP JSON 본문), completion(JSON 문자열), review를 가진다. 새 학습 입력도 실제 ChatActionModel 경로에서 request를 캡처해야 한다. model_options의 profile과 토큰 설정은 생성 시 값으로 보존한다.

새 시나리오는 id/group_id/scenario_id/split/input/model_options만 담은 JSONL을 만들고 `node training-prep/cli.mjs prepare --input=../Training/new-scenarios.jsonl --output=../Training/new-inputs.jsonl`로 실제 프롬프트를 오프라인 캡처한다. model_options에는 model, profile, 필요 시 maxOutputTokens/reasoningEffort를 넣는다. 수집기 입력을 new-inputs.jsonl로 지정하면 된다. 과거 진단 로그의 요약만으로 원래 프롬프트를 복원했다고 주장하지 않는다.

## 분리·검증

- 같은 맵 변형·원본 에피소드·말바꿈을 같은 group_id에 묶고 수집 전에 split을 정한다. 자동 의미 유사도 검사는 없으므로 ID를 바꾼 유사 사례의 누출은 사람이 관리한다.
- 기존 회귀 group `legacy-puzzle-lab` 및 scenario ID는 학습/validation에 넣지 않는다. 동일 프롬프트 중복과 그룹/프롬프트의 split 충돌도 거부한다.
- 학습 빌더는 원래 모델 어댑터에 답을 오프라인 재생해 입력 계약, 생성 요청 일치, 후보 검증과 응답 보정 여부를 확인한다. 모델 출력 action을 코드가 ask로 보정하면 학습 정답으로 넣지 않는다.
- 의미 정답은 검수 책임이다. 이 도구는 물리 실행·실제 성공·일반화를 인증하지 않는다. expected는 평가 메타데이터이며 모델 request에 넣지 않는다.
- 결과는 train/validation/eval/rejected.jsonl 및 manifest.json이다. rejected가 있으면 종료 코드 1이며, 통과한 행만 출력한다. manifest는 입력/평가 해시와 건수를 기록한다.
- 학습 입력은 system/few-shot/user 메시지와 마지막 assistant 답이다. 추후 SFT에서 마지막 답에만 loss를 적용하도록 별도 설정·검증해야 한다. tokenizer 토큰 수, GPU 학습, 모델 저장/재로딩은 아직 미실행이다.

## 검증·다음 작업

새 오프라인 데이터 검사 6/6, 기존 인터페이스 검사 31/31 통과. 최초 테스트는 사건 타이밍 fixture를 decision-input fixture로 잘못 선택해 5개 실패했고, 올바른 fixture로 변경 후 재통과했다. 49개 입력 JSONL 추출 성공, 외부 호출 0. 학습 정답은 현재 0건이며 성능 향상을 주장하지 않는다.

전체 Node 회귀는 샌드박스의 로컬 HTTP/WebSocket 제한으로 최초 실패했으며 허용된 실행 환경에서 **307/307 통과**했다. 이후 추가한 prepareInput 경로도 새 검사 6개 재실행으로 확인했다. 추출 JSON 49개의 v1 입력 계약 검사 통과, 25개 시나리오, 메시지 JSON 길이 5,808~16,357 문자(토큰 수 아님). 검수 전 후보 1개를 CLI에 넣어 train/validation/eval 모두 0, rejected 1을 확인했다. 수집기 구문 검사 통과; 실제 로컬 모델 수집과 GPU 학습은 미실행이다. 원본 해시에 관측 fixture와 추출 스크립트를 추가한 재추출본은 `Training/action-v1/evaluation-v2.jsonl`이다(파일 회차 표기이며 행동 계약은 v1).

다음은 새 시나리오/그룹의 학습 입력 생성, 로컬 교사 답 수집과 검수, 별도 미관측 평가셋 확정, 실제 tokenizer 길이 측정 및 소량 QLoRA 시험이다. 이 문서는 코드에 밀접한 준비 기록이다. 지정된 형제 학기 문서 폴더가 없어 그쪽 기록/대장 연결은 미완료이며 대체 문서 폴더를 만들지 않았다. 로컬 Training 출력은 원격 백업이나 제출물이 아니다.

## 같은 날 후속: 실제 수집과 첫 합성 데이터 묶음

### 과거 이력 발견 및 정정

Git 제외 `Training`을 추가 조사해 10/13의 1.7B QLoRA/BF16 LoRA 실험과 10/14 보고서를 발견했다. 위 '학습 정답 0건'은 이번 데이터 준비 작업 기준이며 프로젝트 전체에 과거 학습이 없다는 뜻이 아니다. [기존 보고서](../../Training/TRAINING_REPORT_20261014.md)에 따르면 당시 v2 Q8은 새 합성 시험 43/64였지만 실제 Unreal 이동 요청에 대기를 선택해 기존 모델 대체에는 실패했다. 이 수치는 과거 기록이며 이번에 재시험하지 않았다. 기존 환경·가중치·데이터는 덮어쓰지 않았다.

### 직접 확인한 환경과 수집

LM Studio는 꺼져 있었고 설치 모델은 Qwen3-4B-Instruct-2507 Q4_K_M과 과거 action-1.7b-v1 F16/Q4, 임베딩 모델이었다. Gemma는 현재 목록에 없었다. LM Studio 선택 CUDA 런타임 2.66.0의 로드는 `3221225781`로 실패했다. 과거에도 같은 종료 코드가 기록돼 있었다. 이번에는 기존 프로젝트 내부 b11429 CUDA 실행기를 사용하여 localhost:1241에 실험 전용 Qwen 서버를 실행했다. LM Studio의 엔진 선택이나 설치 파일은 변경하지 않았다.

- 모델 SHA-256: `8cdb57cbb880d313736a9bc4e3d3d2485f145b5e19cf33783746e753e82641fc`
- 서버 실행 파일 SHA-256: `7e236243c9b670c6a49410c03186fd575c57a0efe3fd8a21d8727503d571d5b6`
- context 8192, parallel 1, GPU offload 99, reasoning off, `reliable_lab`, temperature 0, 출력 상한 256.
- 실행 산출물: `Training/action-v1/collection-20261029/`. 최초 3건에서 중단된 qwen4b.jsonl과 전체 64건 qwen4b-full.jsonl을 구분한다. 잘못된 목표 응답도 수집을 계속하도록 수정한 뒤 새 파일로 재실행했다.

### 데이터 범위와 결과

4개 합성 배치/문장 계열 × 좌우 변형 2개 × 판단 유형 8개 = 64건. 계열을 통째로 train 32, validation 16, eval 16으로 분리했다. 동일한 생성 틀을 공유하므로 새로운 실제 맵에 대한 일반화 평가가 아니다. 모든 입력은 selection 단계이며 admission/음성/기억 활용/다단계 계획/실제 물리는 포함하지 않는다. v1 interact의 이동 포함 의미를 유지한다.

| 유형 | 원본 모델 분기/행동 일치 |
|---|---|
| 지정한 레버로 이동 | 8/8 |
| 한 번 조작 | 7/8 |
| 꺼진 레버 켜기 | 7/8 |
| 이미 켜진 레버 켜기 요청 | 0/8 |
| 두 레버 중 대상 미지정 | 0/8 |
| 관측에 없는 버튼 | 8/8 (질문 분기만) |
| 플레이어 전용·조작 후보 없음 | 0/8 |
| 레버 대신 버튼으로 이동하는 정정 | 3/8 |

총 33/64, train 15/32·validation 9/16·eval 9/16. 모델 계약 오류는 11건이다. **질문 문장의 의미 정답률을 포함하지 않는다.** 없는 버튼을 묻는 답 중 레버로 대상을 바꾸거나 사용자의 발화를 잘못 인용한 답이 있었다. 코드가 잘못된 action을 ask로 보정한 경우 원본 모델 성공으로 세지 않는다.

원본을 보존하고 교사 행동 25건은 명시적 대상·행동·목표와 대조해 유지했다. 나머지 39건(질문 32건 포함)은 에이전트가 작성한 합성 정답이다. 사람 검수 0, 엔진 실행 0이며 순수 증류 데이터라고 부르지 않는다. 이 중 **학습 split은 32건뿐**이고 validation/eval은 학습에 넣지 않는다. `cli.mjs review`는 고정 생성기의 입력·기대값·프롬프트·그룹이 일치할 때만 에이전트 작성 검수 규칙을 적용하며 일반 플레이 로그를 자동 승인하지 않는다. 라벨 출처와 교사 원본 응답 해시를 SFT 메타데이터까지 전달한다.

### 재현과 다음 경계

LiveDemo에서 새 출력 디렉터리 이름을 사용한다.

```powershell
node training-prep/cli.mjs generate --output=../Training/action-v1/new-suite
node training-prep/cli.mjs collect --input=../Training/action-v1/new-suite/all.jsonl --output=../Training/action-v1/new-teacher.jsonl --model=capstone-data-qwen4b --url=http://127.0.0.1:1241/v1/chat/completions
node training-prep/cli.mjs review --input=../Training/action-v1/new-teacher.jsonl --output=../Training/action-v1/new-review
node training-prep/cli.mjs build --input=../Training/action-v1/new-review/reviewed.jsonl --eval=../Training/action-v1/new-suite/eval.jsonl --output=../Training/action-v1/new-release
```

서버는 위 명령과 별도로 실행해야 한다. `training-prep/prepare-sft.py`는 로컬 tokenizer만 읽어 기존 Training/train.py의 prompt/completion/split_group 형식으로 변환한다. 이번 `sft-001`은 32/16/16건, 토큰 길이 3189–3527, 4096 초과/잘림 0. 모델 가중치 학습은 하지 않았다. 보존한 요약: [모델 결과](evidence.zip), [생성 명세](evidence.zip), [토큰 측정](evidence.zip).

새 데이터/시나리오 검사 **8/8**, 인터페이스 **31/31**, 64개 교정 답의 실제 어댑터 오프라인 재생, JSONL 릴리스 거부 0건을 확인했다. 전체 Node 307개는 앞선 준비 단계 결과이고 이번 추가 이후 전체 재실행 결과로 표현하지 않는다. 이번 수집은 학습 기반과 실패 유형을 확인하는 작은 파일럿이다. 더 넓은 실제 상태·미관측 평가·사람 검수 없이 대량 복제하거나 최종 성능으로 발표하지 않는다.

## 폴더 통합 검증


통합 검증: 신규 파일 44개 → 20개(Git의 새 비추적 파일 기준). 학습 입력 생성/준비 64건, 검수 없는 빌드 입력 64건 전부 거부 및 학습 출력 0건을 확인했다. Python 변환기 --help와 기존 경로 참조 검사도 통과했다. 전체 Node 실행은 332/333 통과, 기존 coordinator-sjy HTTP 검사 한 건이 model_transport_unconfirmed로 실패했다. 해당 파일과 통합 학습/탐색 검사를 권한 있는 환경에서 재실행해 41/41 통과했으며 동일 실패는 재현되지 않았다. 인터페이스 31/31 통과. 실제 Unreal과 실제 모델 수집/학습은 파일 통합 후 다시 실행하지 않았다. 공유 소스 4개는 HEAD와 바이트 일치한다.
