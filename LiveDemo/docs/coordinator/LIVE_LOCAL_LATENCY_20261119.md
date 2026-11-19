# 2026-11-19 GPU 실행 복구·입력 캐시·전사 종료 대기 개선

사용자 요청: 먼저 실행 환경을 정상화하고, 발화 중 입력 처리 재사용(1)과 발화 종료/전사 안정화 대기 개선(2)을 수행한다. **Live 대화 + 로컬 행동 판단** 두 AI를 유지한다. 추가 STT/판단 AI, 문장별 추측 실행, v2 런타임 전환은 없다.

## 관측과 변경 범위

- 기존 LM Studio CUDA 실행은 `3221225781 / C0000135`로 실패했다. DLL 각각은 로드되지만 PATH 설정만으로 서버 실행은 복구되지 않았다. 설치된 실행 파일·런타임 DLL·CUDA vendor DLL을 같은 프로젝트 로컬 폴더에 복사하면 실행됐다. DLL 검색/배포 경계의 문제로 보며 정확한 로더 내부 원인까지 증명한 것은 아니다.
- 새 `scripts/run-local-decision-server.ps1`은 설치 파일을 읽어 `local-checks/<runtime>-bundled/`에 복사한다. 기존 복사본은 해시가 같은지 검사하고 다르면 중단한다. LM Studio 설치본·전역 설정을 수정하거나 새 모델을 다운로드하지 않는다. PowerShell 재실행 시 Get-FileHash 모듈을 못 찾는 문제는 .NET SHA256으로 바꿔 해결했다.
- 실제 사용한 런타임은 `llama.cpp-win-x86_64-nvidia-cuda12-avx2-2.73.0`, 실행 파일 버전 `0.9.0-dev / 494d0f4`, GPU는 RTX 4080 SUPER이다. 모델 서버가 NVIDIA 프로세스 목록에 나타나고 실제 구조화 응답을 반환했다.
- 기본 모델은 설치된 Qwen3-4B-Instruct-2507 Q4_K_M, 별칭 `live-local`, loopback 포트 18346, context 8192, GPU layers 99, 단일 slot이다. 별도 RAM prompt cache는 끄고 현재 slot의 prefix cache만 사용한다. 서버/slot을 다른 세션이나 비교 실험과 공유하지 않는다.

## 1. 발화 중 입력 캐시

`src/jev-live/llama-prefill.mjs`는 명시적으로 선택하는 llama.cpp 전송 어댑터다. 기존 OpenAI 호환 경로는 그대로 사용할 수 있다.

- Live 전사 조각을 모아 최대 600ms 단위로 예열한다. 동시에 1개 요청만 수행하고 대기 입력은 가장 최신 것 1개로 교체한다. 매 조각마다 전체 행동 JSON을 생성하지 않는다.
- `/apply-template`으로 모델 입력을 만들고 `/completion`의 `n_predict:0`, `cache_prompt:true`, `id_slot:0`으로 입력 prefix를 예열한다. 현재 vendor 런타임은 0을 요청해도 **1토큰을 생성**한다. 이 출력은 무조건 버리고 JSON/의도/실행 입력으로 사용하지 않는다. 1토큰 초과 반환이면 예열 기능을 중단한다. 따라서 엄밀한 무출력 prefill이라고 표현하지 않는다.
- 최종 전사가 확정되면 대기 예열을 제거하고 진행 중 예열을 취소한 뒤 최종 판단을 수행한다. 예열 timeout은 3초다. 발화 교체·입력 중단·종료에서도 예열을 취소한다.
- 예열에는 현재 보유한 공개 관측을 사용한다. 최종 판단은 기존 `committed()`에서 새로 관측하고 전체 전사/대화/현재 상태를 다시 전달한다. 입력이 바뀌면 토큰 prefix만 재사용할 수 있고, 이전 판단 결과를 재사용하지 않는다. 최신 턴/권한/후보/v1 계약 검사는 그대로다.
- 캐시 효율 때문에 context를 문장 앞에 옮기는 실험은 의미 정확도 회귀가 있어 **철회**했다. 기존 `current_user_text → history → context` 순서를 유지한다. 현재 재사용의 주된 대상은 공통 정책과 변하지 않은 전사 앞부분이다.

llama.cpp의 [서버 API 문서](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md)를 참고했지만, 실제 vendor 런타임의 반환 토큰 수와 cache 통계는 별도 측정했다.

## 2. VAD에서 이미 기다린 무음을 중복 계산하지 않기

`MicrophoneUtterances`의 종료 사건에 실제 관측한 `silence_ms`를 추가하고 Jev/일반 로컬 Live 경로에서 사용한다.

- 종전: VAD가 무음 1000ms를 기다린 뒤 다시 settle 1800ms를 기다렸다.
- 변경: VAD가 이미 확인한 무음 + 이후 경과 시간이 합계 1800ms 이상이면 settle 조건을 만족한다.
- **마지막 전사 조각 이후 1700ms 안정화 조건은 유지**한다. 늦은 전사, 부정/정정, 발화 재개는 계속 기다린다. 무음 metadata가 없거나 전사만으로 시작한 fallback은 기존 보수적 대기를 유지한다.
- 조건이 맞으면 음성 종료 뒤 대기를 2800→1800ms로 줄일 수 있다. 늦은 전사가 지배적인 경우 절감이 없을 수 있다. Live의 upstream 전사 완료를 확인한 것은 아니며, 안정화 휴리스틱의 한계는 남는다.
- 로그에는 `confirmed_silence_ms`, `after_vad_ms`, `transcript_quiet_ms` 및 `local.prefill_*` 사건/최종 모델 cache 통계를 기록한다. 첫 실제 재생 ACK는 여전히 없으며 근접 음성을 요청에 임의로 연결하지 않는다.

## 실행

저장소 루트에서 두 창을 순서대로 실행한다. 첫 창을 유지한 채 두 번째 창에서 Live/Unreal을 연다.

```powershell
.\Start-LocalDecisionServer.cmd
.\Start-Test1016-LocalFast.cmd
```

판단만 기록하려면 두 번째 명령에 `--observe-only`를 붙인다. 기존 `Start-Test1016-LocalLive.cmd MODEL_ID`와 Jev 경로도 유지한다. `LocalFast`는 GPU 서버를 자동 시작하지 않으며, API 키는 기존 실행기와 같은 경로를 사용한다.

다른 설치 모델은 `Start-LocalDecisionServer.cmd -ModelPath "절대경로.gguf"`로 선택할 수 있다. 별칭 기본값은 `live-local`이어서 두 번째 명령은 같다. 모델 변경 시 같은 기대값으로 다시 검사해야 한다. 직접 실행은 `node scripts/run-jev-live.mjs --local-model=live-local --llama-prefill`이다.

```powershell
# LiveDemo 폴더, 동일한 의미 회귀 검사
node scripts/test-jev-v4.mjs --local-model=live-local --llama-prefill --suite=quality/local-live-independent.json --group=holdout --recheck
```

## 측정과 검증

| 항목 | 결과 | 경계 |
|---|---|---|
| 기존 CPU 의미 14개 | 9/14, 중앙값 19.826초 | 이전에 보존한 원본, 모델/양자화 동일 |
| 최종 GPU 의미 14개 | **9/14**, 중앙값 **0.9375초**, 0.834–1.371초 | 서버 런타임도 달라 순수 GPU 효과만 분리한 수치는 아님 |
| 최종 GPU 반복 | **9/14** | 기대값 변경 없음, 새로운 미사용 사례로 세지 않음 |
| 예열 없이/있이 4문장×3회 쌍 비교 | 중앙값 **1.001→0.923초**; 각 쌍 절감량 중앙값 **0.051초** | 합성 텍스트, 부분 입력 예열 완료 후 최종 입력 시점부터 측정 |
| 예열 비교 반환 역할 | 12/12쌍 동일, 오류 0 | 같은 역할이라는 뜻이며 정답이라는 뜻 아님 |
| 최종 판단의 재사용 prefix | 555–556토큰 | 예열마다 생성된 1토큰은 전부 폐기 |
| 전체 Node 회귀 | **690/690** | 마지막 예열 중단 guard 추가 전 전체, 추가 후 해당 집중 재검사 통과 |
| 최종 집중 | **51/51** | 타이밍·정정·재개·취소·HTTP·v1 명령/이벤트 trace |
| 행동 인터페이스 | **31/31** | 기존 v1 실행 유지, v2 적용 완료를 뜻하지 않음 |
| 실행기 smoke | 실제 모델 probe·relay 시작·정상 종료·보고서 생성 통과 | 원격 Live 연결/사람 음성/Unreal 실행 시험 아님 |

CPU와 최종 GPU에서 실패한 항목은 동일한 `n03,n04,n06,n08,n14`다. 모두 최종 역할이 ask로 남았다. **GPU 실행과 지연 개선은 완료했지만 의미 판단 품질은 아직 9/14이고 불필요한 재질문 문제가 남는다.** 사람 마이크·실제 Live 전사 지연·엔진 이동·청취 체감 개선은 이번에 재검증하지 않았다.

중간 입력 재배치/전송 분리 실험에는 3/14, 5/14, 6/14 결과도 있었다. 원래 입력 순서 복원 및 서버 RAM cache 비활성화 후 9/14가 두 번 재현됐다. 개별 설정과 런타임 수치 차이의 인과를 완전히 분리했다고 주장하지 않는다. 최초 예열 실험은 서버의 별도 RAM 캐시가 과거 전체 입력까지 복구해 주는 효과가 섞여 최종 성과로 쓰지 않았다. 위 표는 RAM cache를 끄고 요청 사이 slot 입력을 바꿔 분리한 측정이며, 총 연산량 감소/전체 대화 완료 시간 감소를 뜻하지 않는다.

## 근거 보존·후속

로컬 전용 `evidence/20261119-streaming-latency/`에 before/after 소스, CUDA probe, 서버 로그, 중간/최종 실험, 전체/집중/interface 로그, `measurement-summary.json`을 보존했다. 최종 의미 결과는 `evidence/live-local-chat/1795051294009-regression/`, 반복은 `1795051386729-regression/`이다. 비교 원본은 `paired-isolated/`; `paired/`, `paired-final/`, `transport/`는 중간 결과다. 검사 스크립트와 복사된 런타임은 ignored `local-checks/`에 둔다. 기존 원본은 삭제하지 않았다.

다음 사람 시험에서는 요청별 원본 전사·VAD 무음·예열/최종 모델 시간·재질문 이유·엔진 moving을 함께 수집한다. 모델 비교는 기존 기대값과 별도 미사용 사례를 고정하고 수행한다. 캐시나 대기시간을 줄인 사실만으로 의미 문제를 해결했다고 판정하지 않는다.

형제 학기 문서 폴더 `../게임캡스톤디자인`이 없어 이 저장소에 기록했다. 문서 폴더를 새로 만들거나 외부 공유/백업 완료로 표현하지 않는다. 사용자 기존 미커밋 변경은 보존했고 커밋/푸시는 하지 않았다.
