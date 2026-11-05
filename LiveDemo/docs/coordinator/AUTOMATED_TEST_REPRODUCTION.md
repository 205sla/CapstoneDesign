# 협동 AI 자동 시험 재현

2026-11-05. 기존 협동 신뢰성 수정과 Terra/Gemma/Qwen 시험을 다른 PC에서 실행하기 위한 안내다. 제품은 대화 AI + 행동 AI 두 개이며, 각 시험은 행동 AI 하나만 선택한다. 모델 실패 시 다른 모델로 자동 전환하지 않는다.

## 필요한 환경

- Node.js 22.17 이상, npm, Git, Git LFS. `LiveDemo/package-lock.json`으로 의존성을 설치한다.
- 언어 시험: 선택한 API 모델의 접근 권한 또는 LM Studio의 OpenAI 호환 로컬 서버와 해당 모델. Unreal 없이 실행한다.
- 엔진 시험: Windows, Unreal 5.8(이번 PC는 5.8.3), Visual Studio C++/Windows SDK, 이 체크아웃의 **Development Editor 빌드**. `CapstoneDesign.uproject`의 모듈/플러그인을 빌드하고 LFS 맵·에셋을 받는다. 다른 PC에 기존 `Binaries`를 복사하는 것으로 대체하지 않는다.
- 합성 음성: 엔진 조건에 더해 Live·확정 전사를 이용할 API 키. 실제 마이크나 오디오 장치는 쓰지 않는다. 녹음이 아니라 저장소의 합성 WAV를 전송한다.
- Git 저장소는 GitHub, `.lfsconfig`의 LFS 저장소는 기존 Azure다. **두 곳의 읽기 권한**이 필요하다. LFS 포인터만 받은 파일로 시험하지 않는다.

저장소 루트에서 시작한다. 코드만 검사할 때는 LFS 음성 경로만 받아도 된다. 엔진 시험에는 전체 맵/에셋이 필요하다.

```powershell
git lfs install
git lfs pull
cd LiveDemo
npm ci
npm run test:cooperative:inputs
npm test
npm run test:interface
```

언어 시험을 위한 최소 LFS 다운로드는 `git lfs pull --include="LiveDemo/quality/cooperative-reliability/speech/*.wav" --exclude=""`다.

## 한 실행기로 재현

먼저 `--dry-run`으로 실행할 시험을 확인할 수 있다. 이 옵션은 모델/엔진을 호출하거나 결과 폴더를 만들지 않는다. 실제 실행에는 모델 이름뿐 아니라 해당 서버에서 모델을 로드해야 한다.

```powershell
node scripts/run-cooperative-tests.mjs --profile=gemma12 --mode=language --dry-run
node scripts/run-cooperative-tests.mjs --profile=gemma12 --mode=language
node scripts/run-cooperative-tests.mjs --profile=gemma26 --mode=language
node scripts/run-cooperative-tests.mjs --profile=qwen-thinking --mode=language
```

기본 로컬 주소는 `http://127.0.0.1:1234/v1/chat/completions`. 주소가 다르면 `--model-url=...`, 서버 모델 식별자가 다르면 `--model=...`를 지정한다. 가중치·양자화까지 같다는 뜻은 아니므로 변경 조건을 결과와 함께 보고한다. 고정 프로필 외 임의 모델을 검증된 비교 모델로 표시하지 않는다.

Terra high 실행은 키 **파일 경로**를 명시한다. 파일 내용은 인증에만 사용하며 명령 인자로 키 값을 쓰지 않는다. 이 명령과 Live 시험에는 API 비용이 발생한다.

```powershell
node scripts/run-cooperative-tests.mjs --profile=terra --mode=language --key-file=D:/private/api-key.txt
$env:UE_EDITOR_CMD = 'D:/Epic/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe'
node scripts/run-cooperative-tests.mjs --profile=terra --mode=engine --key-file=D:/private/api-key.txt
node scripts/run-cooperative-tests.mjs --profile=terra --mode=focused --key-file=D:/private/api-key.txt
node scripts/run-cooperative-tests.mjs --profile=terra --mode=live --key-file=D:/private/api-key.txt --live-key-file=D:/private/live-key.txt
```

환경 변수 대신 `--editor=실제경로`를 지정할 수 있다. 로컬 모델도 같은 엔진 모드를 지원하며 행동 API 키는 필요 없다. `--mode=all`은 언어 4묶음 → 실제 3방 → 집중 유지 → 합성 점검 순서다. `--mode=hold`는 제안 수락 선행 시험을 생략한 독립 유지 진단이다. `--seed=17`이 기본이며 합성 점검은 기존 조건인 42를 사용한다.

실행기는 자체 임시 게임 프로세스를 열고 종료한다. 사용자가 열어 둔 에디터·기존 게임 세션을 시험 대상으로 삼지 않는다. 엔진 시험의 플레이어 위치/장치 사용은 작성된 시험 입력이며 AI 이동·접촉·해제를 직접 성공으로 설정하지 않는다.

## 고정한 입력과 조건

| 항목 | 저장 위치 / 범위 |
|---|---|
| 개발 8, 별도 평가 20, 발언 대조 7 | `quality/cooperative-reliability/*-cases.json`, `speech-controls.json` |
| 기존 17 대조 | `scripts/test-cooperative-session-repair.mjs`의 고정 사례와 실행 전 `.expectations.json` |
| 합성 음성 14개·정확한 문장 | `quality/cooperative-reliability/speech/` (WAV는 Git LFS) |
| 입력 출처·원본 바이트 SHA-256 | `quality/cooperative-reliability/manifest.json` |
| 시험용 기본 설정 | `quality/cooperative-reliability/action-model.json` |
| Qwen 전송 조건 | `scripts/cooperative-thinking-proxy.mjs`, 실행 결과 `thinking-transport/transport-policy.json` |

35개 JSON 사례와 14개 WAV·전사 파일은 당시 시험 입력의 바이트를 그대로 복사했다. `heldout`은 **원래 개발에서 분리한 사례의 이름**이다. 이미 결과를 확인한 자료이므로 이번 재실행을 새 독립 검증이라고 부르지 않는다. 기대 결과를 출력에 맞춰 느슨하게 바꾸지 않는다.

기본 모델 프로필은 Gemma12 `google/gemma-4-12b-qat`, Gemma26 `google/gemma-4-26b-a4b-qat`, Qwen `qwen3-4b-thinking-2507`, Terra `gpt-6.1-terra/high`다. 로컬 프로필은 reliable_lab/512 출력 설정, Gemma reasoning none을 사용한다. 언어 요청 제한은 Terra/Gemma 60초, Qwen 120초다. 기존17의 미지정 제한은 이전에 130초였으므로 이번 공통 실행기의 명시 제한과 구분한다. 엔진의 모델 요청 제한은 기존대로 120초이며 각 행동/발언 검사의 제한은 별도로 유지한다.

Qwen은 Instruct 추론 스위치를 켠 것이 아니라 **별도 Thinking 가중치**다. 당시 사용한 파일은 `lmstudio-community/Qwen3-4B-Thinking-2507-GGUF/Qwen3-4B-Thinking-2507-Q4_K_M.gguf`, 2,497,280,448바이트, SHA-256 `899e910ac7d04373bedca3779f8a1d7330e1988f332b6bb7bbef9dec703455be`다. LM Studio 32k 문맥·병렬1로 로드한다.

```powershell
lms load qwen3-4b-thinking-2507 --context-length=32768 --parallel=1 --yes
```

Qwen 실행기는 빈 로컬 포트에서 시험용 중계기를 시작/종료한다. 기존 시험의 총 생성 예산8192·temperature0.6·top_p0.95·top_k20·min_p0을 적용하고 프롬프트·스키마·최종 답변은 그대로 통과시킨다. 생성 추론 전문은 중계 로그에서 길이·해시로 대체한다. 제품의 기본 모델 설정은 변경하지 않는다. 다른 조건의 Qwen 시험에는 별도 프로필/기록이 필요하다.

## 결과 읽기와 재실행

기본 결과는 저장소의 `Saved/CoopReproduction/시각-고유ID/`에 생성한다. `--output=새경로`로 바꿀 수 있으나 기존 폴더는 거부한다. 실행 위치가 달라도 입력/코드는 스크립트 기준으로 찾는다. 상대 출력·키·엔진 경로는 명령을 실행한 폴더 기준이다.

- `run.json`: 모델, 조건, Node, Git HEAD/미커밋 상태, 입력/소스 해시, 각 묶음 종료 코드와 실행 시간.
- `sources/`: 해당 실행의 제품·시험 소스/입력 사본. 키와 개인 설정은 포함하지 않는다.
- `heldout.json`, `development.json`, `existing.json`, `speech-controls.json`: 실제 모델 입력·응답·판정·시간. 같은 이름 `.log`는 실행 로그.
- `engine/`, `focused/`, `live/`: 실제 Unreal 보고서·진단·엔진 로그. 언어 모드에서는 생성하지 않는다.
- 실패한 묶음이 있어도 다음 독립 묶음을 실행하고 마지막 종료 코드는 실패로 남긴다. 엔진 내부 선행 단계 실패 뒤 미실행 단계는 성공으로 세지 않는다.

`--check`는 파일 무결성 검사일 뿐 모델 성능 검증이 아니다. 단위 시험, 실제 모델 의미 검사, 실제 엔진, 합성 음성, 사람 플레이는 서로 다른 증거다. 시드 변경은 같은 생성 문법 내 변형이며 새로운 퍼즐 구조 일반화가 아니다. 동일 모델도 하드웨어/서버 버전/샘플링에 따라 결과·지연이 달라진다.

<a id="historical-evidence"></a>
## 과거 결과와 원시 근거

[신뢰성 수정](COOPERATIVE_RELIABILITY_20261105.md), [Gemma12](LOCAL_COOP_COMPARISON_20261105.md), [Gemma26](GEMMA26_COOP_COMPARISON_20261105.md), [Qwen Thinking](QWEN_THINKING_COOP_COMPARISON_20261105.md)는 당시 결과이며 이번 실행 결과로 덮어쓰지 않는다. Qwen 자료 ID는 학기 기록에서 중복 S-204를 S-207로 정정했다.

원시 API/엔진 로그의 영구 보관은 별도 학기 문서 폴더 `게임캡스톤디자인/진행기록/`의 `20261105_협동요청역할유지수정`, `20261105_로컬모델동일협동비교`, `20261105_Gemma26B동일협동비교`, `20261105_Qwen추론동일협동비교` 아래 `근거/`와 manifest다. 이 폴더는 코드 저장소에 포함되지 않으며 다른 PC에 자동 다운로드되지 않는다. 새 시험에 필요한 입력/실행 도구는 위 저장소 경로만 사용한다.

이번 정리의 검증·main 반영 범위는 [반영 기록](PORTABLE_COOP_PUBLICATION_20261105.md)을 따른다.
