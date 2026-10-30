# Puzzle Lab 현재 구현의 실행 위치와 데이터 흐름

2026-10-18 로컬 작업 트리와 이 PC 설정 기준이다. `Start-CoordinatorEditor.cmd`로 여는 `/Game/Maps/LV_PuzzleLab`, `COORDINATOR_MODE=unreal`, native 음성 패널, 로컬 STT 활성 경로를 설명한다. 기반 HEAD `d64566879cb5c6b44a599cc609bf8e73491f41c9` **이후 미커밋 변경을 포함**한다.

[교수님 설명·PDF·SVG·PNG](../../../../게임캡스톤디자인/발표자료/20261018_현재구현전체구조/README.md) · [소스 해시와 설정 요약](../../../../게임캡스톤디자인/발표자료/20261018_현재구현전체구조/구현근거.json)

외부 OpenAI Live가 대화 음성을 생성한다. 로컬 PC에서는 Unreal, Node 중계·조정기, Python Whisper, LM Studio 행동 모델 서버가 실행된다. 대화·행동 AI 두 역할을 유지하고, Whisper는 별도 음성 인식 모델로 구분한다. 조정기·기억·검사·엔진 실행은 일반 코드다.

## 실행 위치와 연결

| 경계 | 현재 구현 | 근거 |
|---|---|---|
| 실행 시작 | CMD가 PowerShell 런처 실행. 기본 맵 `LV_PuzzleLab`, 이 PC 행동 모델 설정을 환경 변수로 전달 | [런처](../../scripts/run-coordinator-editor.ps1) |
| Unreal ↔ Node | 기본 `127.0.0.1:3000`, 음성/UI `/native`, 게임 관측·명령 `/unreal`. 로컬 접근과 구분 헤더 검사 | [서버](../../src/server.mjs), [음성 컴포넌트](../../../Plugins/GPTLiveBridge/Source/GPTLiveBridge/Private/GPTLiveVoiceComponent.cpp) |
| Node ↔ OpenAI | `wss://api.openai.com/v1/live/sessions`, PCM 24kHz. 코드 기본 모델 `gpt-live-1` | [native 세션](../../src/native-live-session.mjs) `create/appendAudio`, [세션 설정](../../src/live-session.mjs) `sessionConfig` |
| Node ↔ Python | 지속 실행 자식 프로세스, JSON-lines 표준 입출력. 로컬 모델 파일로 한국어 STT | [음성 입력](../../src/local-speech.mjs), [Python worker](../../scripts/local-speech-worker.py) |
| Node ↔ 행동 모델 | 이 PC는 `http://127.0.0.1:1234/v1/chat/completions`, `google/gemma-4-12b-qat`, `reliable_lab`, reasoning `none`, max tokens 512 | [조립](../../src/coordinator/runtime.mjs), [행동 모델 어댑터](../../src/coordinator/chat-action-model.mjs), [설정 안내](VOICE_RELIABILITY.md) |

Python worker는 CPU int8, 4개 스레드, 한국어, 로컬 파일만 사용한다. `turbo` 선택은 이 PC의 선택형 `local-speech.local.json`에서 확인했다. GPU 실행을 가정하지 않는다. Live 모델명은 코드 기본값이며 실행 시 `LIVE_MODEL` 재정의 여부는 여기서 확인하지 않았다.

## 입력과 판단

`NativeLiveSession.appendAudio()`는 마이크 PCM을 로컬 STT와 Live에 나란히 보낸다. 따라서 STT의 로컬화가 외부 음성 전송 제거를 뜻하지 않는다. `useLocalTranscription()`이 켜지면 Live 사용자 전사·위임 이벤트를 행동 제출에서 제외하고, `localTranscript()`가 로컬 확정 문장을 기존 조정기 경로에 제출한다.

Live에 추가하는 앱의 확정 전사 안내는 현재 문장의 앞부분 최대 70자다. PCM 원음 전송과 구분되며, 전체 긴 전사를 항상 문자로 전달한다는 의미는 아니다.

조정기는 같은 행동 AI를 요청 판정(admission)과 후보 선택(selection)에 사용한다. 요청·대화·세션 기억·현재 관측·현재 실행·최근 결과를 전달한다. 이 PC의 `preflight_replans=1`은 실행 전 관측 변화에 대한 제한 재판단이며, 실행 중 모든 상황 변화를 대상으로 한 연구용 재판단 정책 구현을 뜻하지 않는다.

- [대화 어댑터](../../src/coordinator/dialogue-adapter.mjs): `useLocalTranscription`, `localSpeechStarted`, `localTranscript`, `assessSpeech`.
- [조정기](../../src/coordinator/coordinator.mjs): `submit`, `admit`, `decisionInput`, 실행 전 재관측·검사와 명령/결과 수명 관리.
- [기억](../../src/coordinator/memory.mjs): 세션 메모리의 발화 목록과 관련 내용 선택. 별도 LLM·벡터 DB 없음.

## 관측과 실제 실행

[PuzzleLabAIBridge](../../../Source/CapstoneDesign/PuzzleLabAIBridge.cpp)의 `Observe`는 관측 시스템의 현재 상태에서 공개된 객체·위치·선택 속성을 읽고, `move_to`, `interact`, `occupy_plate`, `wait` 후보를 만든다. `visibility=visible`은 관측 영역 공개 기준이며 카메라 영상 인식을 의미하지 않는다. 객체/종류/행동 후보 등 게임 작성자가 제공한 정보를 모델이 추론한 성과와 구분한다.

선택 결과는 Node와 Unreal 양쪽에서 유효성을 검사한다. Unreal이 경로 탐색·이동·접촉·상호작용을 수행하고 실제 결과를 반환한다. `move_to` 완료는 도착이며 장치 조작을 의미하지 않는다. `interact` 성공도 장치가 한 번의 조작을 받아들였다는 의미로, 문 열림 등의 후속 효과까지 자동 확정하지 않는다.

[대화용 관측](../../src/coordinator/dialogue-game-context.mjs)은 실행 내부 값을 제외한 공개 사실을 축약·갱신해서 Live에 전달한다. 행동 AI의 전체 판단 입력과 대화 AI의 설명용 입력은 구분된다. 기억은 대화 어댑터와 조정기가 결합하고 게임 필터는 대화를 포함하지 않는다.

## 출력 검사와 남은 범위

[재생 검사](../../src/speech-playback-gate.mjs)는 Live PCM과 출력 자막을 모아, [실행 안내 검사](../../src/coordinator/speech-grounding.mjs)로 현재 요청·대상·행동·엔진 상태를 대조한다. 현재 구현의 한국어 표현 패턴 범위에서 근거 없는 실행·완료 안내를 보류한다. 새 발화는 이전 안내 큐를 비우지만, 그 자체로 실행 중인 게임 행동을 취소하지 않는다. 추가 대기와 긴 발화·누락 자막의 보류 가능성이 있다.

현재 설정이 없는 PC 또는 STT off에서는 기존 Live 경로를 사용한다. 이 그림을 브라우저 데모나 mock 경로의 설명으로 재사용하지 않는다. 게임 로그와 모델 상태 표시는 진단 근거이며 LLM 응답 자체를 게임 실행 성공으로 세지 않는다.

로컬 [연결 상태 검사](../../src/coordinator/action-model-status.mjs)는 서버 접속과 대상 모델 준비 상태를 패널에 표시한다. [진단 로그](DIAGNOSTICS.md)는 전사·요청·모델 호출·명령·엔진 결과를 실행별로 연결한다. 세션 기억과 보고용 진단 파일은 목적이 다른 데이터이며 별도의 AI나 기억 DB로 그리지 않았다.

검증 수치는 [10/16 기록](LOCAL_SPEECH_GROUNDING_FIX_20261016.md)과 [기계 판독 결과](../../quality/local-speech-verification-20261016.json)를 재사용한다. Node 265/265·native 4/4·빌드, 실제 로컬 STT/모델/엔진 5/5와 Live 포함 최종 7/7은 합성 음성 시험 범위다. 새 사람 마이크·청취·전체 지연·문/발판 전체 경로, 팀원 학습 모델의 실제 적용, LoRA·재판단 비교는 별도 검증이다.

이번 작업은 구조 문서·그림 작성과 문서 검수다. 런타임 코드·에디터·실행 중 서비스는 변경하지 않았다.
