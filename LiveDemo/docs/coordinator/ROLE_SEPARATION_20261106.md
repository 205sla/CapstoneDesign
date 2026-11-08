# 대화 의도와 행동 선택의 분리 — 2026-11-06

사용자 선택: GPT Live 유지보다 역할 분리를 우선한다. **Realtime 대화 AI 한 개 + 로컬 행동 AI 한 개**로 실행하는 `-RoleSeparated` 경로를 추가했다. 기존 Live 경로와 Unreal v1 실행 계약은 유지한다. 자동 v2 전환이나 세 번째 추론 AI는 없다. 11월 5일 시작해 6일 마무리한 작업이다.

## 실제 바뀐 책임

| 담당 | 새 경로의 입력 → 출력 |
|---|---|
| Realtime 대화 AI | 사람 음성/텍스트 + 공개 관측/장부 → `interpret_cooperative_turn` 함수 인수: 의도, 역할 목표, 대상 ID, 시작 방식, 공개 해제 조건, 합류 대상 |
| 일반 코드 | 현재 사용자 턴/관측 범위/ID/권한 검증 → 역할에 맞는 현재 실행 후보만 구성 |
| 로컬 행동 AI | 구조화된 역할 + 가능한 후보 → 후보별 적합 여부와 0–100 적합도. 원문 대화 해석, 계획 생성, 완료 판정, 음성 검증을 맡지 않는다. |
| 일반 코드 | 모델 적합도 + 작은 공개 거리 우선도 → 선택 후보 확정 → 최신 guard/상태 재검사 |
| 기존 Unreal 실행기 | 허용된 v1 명령 → 실제 이동/조작/접촉/해제/도착 이벤트 |
| Realtime 대화 AI | 코드가 보낸 현재 실행 사실과 합의된 후속 역할 → 음성 안내 |

`approach`는 `move_to`, `activate_once`는 접근을 포함한 1회 `interact`, `maintain_contact`는 `hold_plate(until=cancelled)`로 연결된다. 모델이 함수 이름이나 실행 코드를 생성하지 않는다. 여러 대상은 사람이 어느 쪽이든 허용한 경우에만 전달하도록 대화 계약을 정했다. 자연어의 이러한 허용을 정확히 해석하는 것은 여전히 대화 모델의 책임이다.

HLA의 동일 구현/재현은 아니다. 이번 적합도는 모델이 출력한 **순위용 수치**이며 토큰 로그확률이나 보정된 성공 확률이 아니다. 선택 점수는 `suitability + 5 × utility`; `utility=1/(1+distance_cm/100)`이다. 공개된 AI 자신의 entity 위치와 cm 좌표가 있을 때만 계산하고 없으면 0이다. 방 이름, 장치 문자, 숨은 연결, 시드 정답은 사용하지 않는다. `suitable=false` 후보는 제외하며 전부 제외되면 질문한다. 높은 점수도 권한/실행 조건을 우회하지 못한다.

## 발판 방의 흐름

1. 사람이 발판 유지, 영구 개방 후 해제·합류를 요청한다.
2. 대화 AI가 현재 공개 발판 ID, 영구 개방 predicate ID, 플레이어 ID를 반환한다. 미리 정한 방별 단계 배열은 만들지 않는다.
3. 코드가 공개 조건을 검증하고 로컬 모델이 현재 유지 후보를 평가한다. 선택 뒤 다시 관측하고 Unreal의 마지막 검사를 통과해야 실행한다.
4. 실제 접촉 뒤 유지 상태가 된다. 일시적 문 열림, 사람의 “지나갔어”라는 보고, 정보 질문은 영구 개방 증거가 아니다.
5. 합의한 공개 조건이 참이면 코드가 해제를 요청한다. `stopped=true`와 `released=true`가 오기 전에는 합류를 시작하지 않는다.
6. 현재 이동 후보가 있으면 추가 지시 없이 한 번 합류한다. 후보가 없으면 기다린다. 이 유일한 후속 행동에는 새 모델 계획 호출이 없다.
7. `arrived=true` 후 도착 사실을 음성 모델에 전달한다. 유지 해제와 이미 합의된 후속 이동도 별도로 전달한다.

대화와 이동은 독립적으로 진행하지만, **의도 확정 → 로컬 선택 → 실행 전 검사**는 순차적이다. 말 끝을 기다려서 움직이는 구조는 아니다. 선택 중인 역할을 진행 중이라고 말하지 않도록 새 역할의 자동 음성 응답은 실제 실행 사건까지 보류한다. 동의·정보 질문 등은 별도로 대답한다. CPU에서 행동 모델 호출에 수 초가 걸리므로 빠른 사람 협동 경험을 달성했다는 주장은 하지 않는다.

## 경계와 실패 처리

- Realtime의 일반 JSON 답변이나 음성 전사를 명령으로 파싱하지 않는다. 현재 `turn_id/context_id`에 결합된 완성된 함수 호출만 받는다. 새 발화, 취소, 범위 변경 뒤의 오래된 결과는 폐기한다.
- 함수 인수의 구조/필드 조합이 모순되면 실행하지 않고 같은 대화 모델에 최대 한 번 수정을 요청한다. 새 권한을 코드가 추측하거나 반복 재시도하지 않는다. 실패 기록과 수정 호출을 모두 남긴다.
- 원격 음성 응답이 이미 끝난 뒤 취소가 도착한 경우는 자신이 보낸 취소 event ID와 대응되는 `response_cancel_not_active`만 비치명적으로 처리한다. 다른 오류는 숨기지 않는다.
- 음성 연결 종료는 확인된 협동 발판 유지를 임의로 해제하지 않는다. 명시적 게임 취소는 별도다.
- Realtime 음성의 자연어 전체가 사실이라는 코드 수준의 보장은 아직 없다. 확인된 사건을 공급하고 실행 전 진행 안내를 막지만, 자유 설명에는 환경 추정이나 불필요한 추가 질문이 섞일 수 있다. 음성의 모든 문장을 재생 전에 검증한 결과로 표현하지 않는다.
- 현재 역할 계약은 한 가지 역할과 선택적 유지 후 합류를 지원한다. 기존 범용 다단계 계획 기능을 새 대화 모델이 모두 대체한 것은 아니다. 브라우저 WebRTC는 이 경로를 거부하며 Unreal native PCM 연결을 사용한다.

## 검증과 근거

최종 회차·원본 보존 위치와 해시는 [근거 목록](evidence/20261106-role-separation/index.json)을 따른다. 실패를 포함한 원본은 `Saved/RoleSeparated*`에도 남겼다.

- 기존 경로를 포함한 Node 회귀 **598/598**. 이후 합의된 후속 역할의 음성 문맥 추가에는 관련 **19/19**를 다시 실행했다. 필수 인터페이스 **31/31**, 발판 trace 감사 통과. 모의 왕복은 시드에 따른 ID·표현 및 타이밍 변경, 해제 증거 지연, 이동 후보 부재, 취소 중 늦은 응답, 중복 호출, 잘못된 권한, 일반 JSON 응답 거부를 포함한다.
- 실제 `gpt-realtime` + 로컬 `Qwen3-4B-Instruct-2507` 연결: 모의 월드의 역할/영구 개방 조건 해석·정보 질문 유지·자동 합류·음성 수신 통과. 별도 합성 한국어 PCM 입력도 통과했다. 실제 사람 마이크 시험은 아니다.
- 구현 수정에 사용하지 않은 실제 대화 대조 4개: 칭찬/맞장구, 새 유지 행동의 부정, 원인 정보 질문, 역할 취소를 구별했고 새 실행이 생기지 않았다. 모의 월드이며 광범위한 언어 일반화 검증은 아니다.
- 실제 두 모델 + Unreal: 시드 17과 23에서 첫 방 레버 조작·플레이어 접근, 발판 유지·실제 해제·추가 지시 없는 합류를 확인했다. 시드 23에는 다른 표현, 정보 질문, 릴레이 8초 추가 대기가 있다. 입력은 자동 텍스트, 플레이어 이동/사용은 시험 fixture, NPC 물리는 실제 엔진이다. 생성 음성과 완료 전사를 받았으며 스피커 재생·사람 청취 평가는 하지 않았다.
- 초기 실제 실패: Realtime이 함수 호출 대신 일반 JSON을 출력해 차단됨 → 응답별 도구와 `tool_choice=required` 명시. Qwen이 플레이어 접근 후보를 부적합으로 거부함 → 일반 행동 의미와 실행 가능성/메타데이터 책임 경계 명시. 음성 취소 경합으로 세션 종료 → 취소 event ID 대응. 시드 23의 자기 역할/목적지 혼동 및 잘못된 합류 조건 → 코드 거부 및 한 번의 동일 턴 재판단. 수정에 사용한 회차는 미사용 검증으로 세지 않는다.

이번 PC의 LM Studio CUDA 2.70/2.66 런타임은 GPU·CPU 로드에서 `0xC0000135`로 실패했다. 설치된 CPU 전용 2.40 런타임은 정상 로드했다. 시험은 그 CPU 모델을 사용했으며 LM Studio의 기본 런타임 선택은 원래 2.70으로 돌려놓았다. 새로운 모델 다운로드나 시스템 DLL 설치는 하지 않았다.

## 실행

이 작업에서 로컬 모델은 `role-action-qwen`이라는 ID로 로드했다. 서버/모델이 유지되어 있으면 프로젝트 루트 PowerShell에서:

```powershell
.\Start-ProceduralCoop.cmd -RoleSeparated -Seed 17 -ApiKeyFile "$env:USERPROFILE\Desktop\GPTliveKey.txt"
```

Unreal에서 Play → 기존 AI 패널의 Voice Connect. 이미 실행 중인 에디터는 저장·종료한 뒤 새 옵션으로 연다. 모델 연결 설정은 [role-action-model.json](../../quality/role-action-model.json)이며 `-ActionModelConfig`로 다른 로컬 설정 파일을 지정할 수 있다. 기존 `-RoleSeparated` 없는 실행은 GPT Live 경로다. 추가 C++ 변경/빌드는 없다.

로컬 모델이 내려가 있다면 이 PC에서 확인한 로드 순서는 다음과 같다. 다른 PC는 설치된 모델/런타임에 맞춘다.

```powershell
$lms = "$env:USERPROFILE\.lmstudio\bin\lms.exe"
& $lms server start --port 1234
& $lms runtime select llama.cpp-win-x86_64-avx2@2.40.0
& $lms load qwen3-4b-instruct-2507 --context-length 8192 --parallel 1 --identifier role-action-qwen --gpu off --yes
& $lms runtime select llama.cpp-win-x86_64-nvidia-cuda12-avx2@2.70.0
```

재현 도구:

```powershell
node LiveDemo/scripts/test-role-engine.mjs 17 0 "$env:USERPROFILE\Desktop\GPTliveKey.txt"
node LiveDemo/scripts/test-role-engine.mjs 23 8000 "$env:USERPROFILE\Desktop\GPTliveKey.txt"
node LiveDemo/scripts/test-role-dialogue.mjs --contrasts "--key-file=$env:USERPROFILE\Desktop\GPTliveKey.txt"
```

`test-role-dialogue --fixture-selector`는 실제 대화 AI만 시험하는 분리 진단이다. 두 모델 통합 성과로 합산하지 않는다. `--speech-file=`은 PCM16 mono 24kHz WAV를 실시간 속도로 보내며 합성 입력임을 기록한다.

## 원문/API 확인과 파일

현재 Live client delegation이 의도 본문을 제공하지 않는다는 점은 설치 SDK `openai@7.15.0` 및 [공식 Live delegation 문서](https://developers.openai.com/api/docs/guides/live-delegation)로 확인했다. Realtime 함수 호출/PCM/대화 사건은 [공식 Realtime 대화 문서](https://developers.openai.com/api/docs/guides/realtime-conversations)와 실제 API로 확인했다. Realtime 도구 인수는 별도로 코드 검증하며 strict structured outputs 지원으로 과장하지 않는다.

핵심 원본: [역할 계약·후보 점수](../../src/coordinator/structured-role.mjs), [대화/턴 수명·사실 전달](../../src/coordinator/realtime-role-dialogue.mjs), [native Realtime 연결](../../src/native-realtime-session.mjs), [기존 조정기 연결](../../src/coordinator/cooperative-controller.mjs). v1 decision input에 입력 출처 enum을 추가하고 v1/v2 생성 스키마를 동기화했다. 실행 명령/엔진 계약 버전은 바꾸지 않았다.

형제 학기 문서 폴더 `../게임캡스톤디자인`은 이 환경에서 없어서 저장소 문서에 기록했다. 외부 백업·팀 공유·커밋·병합·푸시 완료를 뜻하지 않는다. 기존 미커밋/스테이징 변경을 보존했다.

## 발표자료

2026-11-06 주간 보고: [두 AI 역할 분리와 협동 검증](https://chatgpt.com/space/page_1140dde335e08191b2a2b753f04344c4). 5장, 약 6분 발표자 메모 포함. 실제 구현·두 시드 자동 시험·사람 시험의 음성 종료와 후보 제한의 한계·미구현 후속 설계를 구분한다. 전체 사람 협동 성능 향상이나 행동 AI의 필요성을 입증한 결과로 표현하지 않는다.

2026-11-06: [두 AI의 역할 분리와 상태 기반 협동 플레이](https://chatgpt.com/space/page_9aafa1cbd22c81919e651d5c7a588903). 약 10분, 12장과 발표자 메모. 기존/신규 역할, 코드와 모델의 판단 경계, 발판 상태 흐름, 병렬 실행 범위, 확인된 효과와 음성 대상 이해 실패를 구분한다. 평가 도구 롤백은 유지하며 보존한 원본 결과를 참고했다.

2026-11-06 발표의 로컬 모델 요청량은 [A/B 원본 재검증](ROLE_LOAD_RECHECK_20261106.md)에 기록했다.
